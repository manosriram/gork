// Latency + quality bench against the live model.
//   bun bench/run.ts <label> [--only id,id] [--runs n]
// Runs every case in bench/cases.ts on a throwaway copy of ~/.gork/gork.db (same bots, accounts and model; the
// scheduler off, Auto mode off, every approval answered no), then writes bench/results/<label>.json and prints
// p50/p90 time-to-first-visible-event and total time, plus routing accuracy.
import { Database } from "bun:sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { CASES } from "./cases";

const args = process.argv.slice(2);
const label = args.find((a) => !a.startsWith("--")) ?? "run";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const runs = args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 1;

process.env.GORK_TRACE = "1";
const data = mkdtempSync(join(tmpdir(), "gork-bench-"));
process.env.GORK_DATA = data;
const dbPath = join(data, "gork.db");
new Database(join(homedir(), ".gork", "gork.db"), { readonly: true }).run(`VACUUM INTO '${dbPath}'`);
new Database(dbPath).run("UPDATE bots SET auto_mode = 0");

const traces: any[] = [];
const log = console.log;
console.log = (...a: unknown[]) => {
  const s = String(a[0]);
  if (s.startsWith("GORK_TRACE ")) traces.push(JSON.parse(s.slice(11)));
  else log(...a);
};

const { openDb } = await import("../src/db");
const { createServer, warmUp } = await import("../src/main");
const { approvals } = await import("../src/shell");
const { events } = await import("../src/tasks");
const db = openDb(dbPath, { starters: true });
const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
warmUp(db); // what gorkd does at startup
await Bun.sleep(1500);
events.on((e: any) => e.type === "approval" && approvals.answer(e.approval.id, false));
const url = (p: string) => new URL(p, server.url).href;

type Result = Record<string, any>;
const results: Result[] = [];
for (let r = 0; r < runs; r++)
  for (const c of CASES.filter((c) => !only || only.includes(c.id))) {
    const conv = await (await fetch(url(`/api/bots/${c.via ?? "gork"}/conversations`), { method: "POST" })).json();
    if (c.clone) {
      const src = db.conversation(c.clone)!;
      const msgs = db.messages(c.clone).filter((m) => m.id > src.summary_upto);
      let first = 0;
      for (const m of msgs) {
        const n = db.addMessage(conv.id, m.role, m.content, m);
        first ||= n.id;
      }
      if (src.summary) db.setSummary(conv.id, src.summary, first - 1);
    }
    for (let i = 0; i < (c.seed ?? 0); i++)
      db.addMessage(conv.id, i % 2 ? "assistant" : "user", i % 2 ? `Noted point ${i}: the garden needs watering on dry days, and tomatoes like six hours of sun.` : `Tell me something useful about gardening, tip ${i}.`);
    for (const [step, text] of [c.text, ...(c.then ?? [])].entries()) {
      const t0 = performance.now();
      const res = await fetch(url(`/api/conversations/${conv.id}/messages`), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: text }) });
      let clientFirst = 0, reply = "", error = "", buf = "";
      const dec = new TextDecoder();
      for await (const chunk of res.body!) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (!line.startsWith("data: ")) continue;
          const e = JSON.parse(line.slice(6));
          if (!clientFirst && (e.delta || e.step || e.delegate)) clientFirst = performance.now() - t0;
          if (e.done) reply = e.done.content;
          if (e.error) error = e.error;
        }
      }
      const clientTotal = performance.now() - t0;
      await Bun.sleep(50); // the trace line is logged as the turn's promise settles
      const tr = traces.findLast((t) => t.conversation === conv.id) ?? { marks: [] };
      const marks: any[] = tr.marks;
      const first = marks.find((m) => m.name === "first_visible");
      const end = marks.findLast((m) => m.name === "turn.end" && m.bot === (c.via ?? "gork"));
      const answeredBy = end?.delegated?.[0] ?? (c.via ?? "gork");
      const calls = marks.filter((m) => m.name === "model.send");
      const out: Result = {
        id: step ? `${c.id}+${step}` : c.id, kind: step ? `${c.kind}+` : c.kind, run: r,
        ttft: first?.at ?? null, total: tr.total ?? Math.round(clientTotal),
        clientTtft: Math.round(clientFirst), clientTotal: Math.round(clientTotal),
        answeredBy, routedOk: step > 0 || c.bot === "any" || c.bot === answeredBy, // follow-ups aren't routing checks
        modelCalls: calls.length,
        promptTokens: calls.map((m) => m.tokens),
        cached: marks.filter((m) => m.name === "model.end").map((m) => m.cached ?? null),
        tools: marks.filter((m) => m.name === "tool.start").map((m) => `${m.bot}:${m.tool}`),
        reply, error, marks,
      };
      results.push(out);
      log(`${(step ? `${c.id}+${step}` : c.id).padEnd(16)} ttft ${String(out.ttft).padStart(6)}ms  total ${String(out.total).padStart(6)}ms  calls ${out.modelCalls}  ${answeredBy}${out.routedOk ? "" : " ✗ (want " + c.bot + ")"}${error ? "  ERROR " + error.slice(0, 80) : ""}`);
    }
  }

const pct = (xs: number[], p: number) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};
const row = (name: string, rs: Result[]) =>
  `${name.padEnd(10)} n=${String(rs.length).padStart(2)}  ttft p50 ${pct(rs.map((r) => r.ttft), 50)} p90 ${pct(rs.map((r) => r.ttft), 90)}  total p50 ${pct(rs.map((r) => r.total), 50)} p90 ${pct(rs.map((r) => r.total), 90)}  calls p50 ${pct(rs.map((r) => r.modelCalls), 50)}`;
const kinds = [...new Set(results.map((r) => r.kind))];
const report = [row("all", results), ...kinds.map((k) => row(k, results.filter((r) => r.kind === k))), `routing ${results.filter((r) => r.routedOk).length}/${results.length}`].join("\n");
log("\n" + report);
writeFileSync(join(import.meta.dir, "results", `${label}.json`), JSON.stringify({ label, at: new Date().toISOString(), report, results }, null, 2));
server.stop(true);
process.exit(0);
