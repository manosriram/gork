// Latency + quality bench against the live model.
//   bun bench/run.ts <label> [--only id,id] [--runs n] [--model id]
// `--model` runs every bot on that model (default: the real db's). Each case's `expect` is checked too (see cases.ts):
// the report says per case what was expected and what happened; results/<label>.md has it as a table. `make evals`.
// Runs every case in bench/cases.ts on a throwaway copy of ~/.gork/gork.db (same bots, accounts and model; the
// scheduler off, Auto mode off, every approval answered no), then writes bench/results/<label>.json and prints
// p50/p90 time-to-first-visible-event and total time, plus routing accuracy.
import { Database } from "bun:sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { CASES, type Expect } from "./cases";

const args = process.argv.slice(2);
const label = args.find((a) => !a.startsWith("--")) ?? "run";
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const runs = args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 1;
const model = args.includes("--model") ? args[args.indexOf("--model") + 1] : null;

process.env.GORK_TRACE = "1";
const data = mkdtempSync(join(tmpdir(), "gork-bench-"));
process.env.GORK_DATA = data;
const dbPath = join(data, "gork.db");
new Database(join(homedir(), ".gork", "gork.db"), { readonly: true }).run(`VACUUM INTO '${dbPath}'`);
new Database(dbPath).run("UPDATE bots SET auto_mode = 0");
if (model) new Database(dbPath).run("UPDATE bots SET model = NULL");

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
if (model) db.setSetting("model", model);
log(`model: ${db.getSetting("model") ?? "(provider default)"}`);
const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, titles: false });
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
        answeredBy, routedOk: step > 0 || c.bot === "any" || answeredBy === c.bot || answeredBy.startsWith(c.bot + "-"), // "browser-bot" is "browser-bot-2" in some dbs; follow-ups aren't routing checks
        modelCalls: calls.length,
        promptTokens: calls.map((m) => m.tokens),
        cached: marks.filter((m) => m.name === "model.end").map((m) => m.cached ?? null),
        tools: marks.filter((m) => m.name === "tool.start").map((m) => `${m.bot}:${m.tool}`),
        reply, error, marks,
      };
      out.checks = check(step ? c.expectThen?.[step - 1] : c.expect, out, step > 0 ? null : c.bot);
      results.push(out);
      log(`${(step ? `${c.id}+${step}` : c.id).padEnd(16)} ttft ${String(out.ttft).padStart(6)}ms  total ${String(out.total).padStart(6)}ms  calls ${out.modelCalls}  ${answeredBy}${out.routedOk ? "" : " ✗ (want " + c.bot + ")"}${error ? "  ERROR " + error.slice(0, 80) : ""}`);
      for (const k of out.checks.filter((k: Check) => !k.ok)) log(`  ✗ ${k.name}: want ${k.want}, got ${k.got}`);
    }
  }

type Check = { name: string; ok: boolean; want: string; got: string };
/** Did the turn behave as expected? Every turn: no error, a reply, at most `maxTools` tool calls (loops), right bot. */
function check(e: Expect | undefined, out: Result, bot: string | null): Check[] {
  const tools: string[] = out.tools.filter((t: string) => !t.endsWith(":delegate"));
  const short = (s: string) => JSON.stringify(s.replace(/\s+/g, " ").slice(0, 80));
  const ks: Check[] = [
    { name: "no error", ok: !out.error, want: "no error", got: out.error || "none" },
    { name: "replied", ok: !!out.reply.trim(), want: "a reply", got: out.reply.trim() ? "a reply" : "nothing" },
    { name: "tool calls", ok: tools.length <= (e?.maxTools ?? 12), want: `≤ ${e?.maxTools ?? 12}`, got: String(tools.length) },
  ];
  if (bot) ks.push({ name: "routing", ok: out.routedOk, want: bot, got: out.answeredBy });
  for (const t of e?.tools ?? []) ks.push({ name: `calls ${t}`, ok: t.split("|").some((o) => tools.some((x) => x === o || x.endsWith(":" + o))), want: t, got: tools.join(", ") || "no tools" });
  if (e?.none) ks.push({ name: "no tools", ok: !tools.length, want: "no tools", got: tools.join(", ") || "no tools" });
  if (e?.reply) ks.push({ name: "reply", ok: e.reply.test(out.reply), want: String(e.reply), got: short(out.reply) });
  return ks;
}

const pct = (xs: number[], p: number) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : null;
};
const row = (name: string, rs: Result[]) =>
  `${name.padEnd(10)} n=${String(rs.length).padStart(2)}  ttft p50 ${pct(rs.map((r) => r.ttft), 50)} p90 ${pct(rs.map((r) => r.ttft), 90)}  total p50 ${pct(rs.map((r) => r.total), 50)} p90 ${pct(rs.map((r) => r.total), 90)}  calls p50 ${pct(rs.map((r) => r.modelCalls), 50)}`;
const kinds = [...new Set(results.map((r) => r.kind))];
const report = [row("all", results), ...kinds.map((k) => row(k, results.filter((r) => r.kind === k))), `routing ${results.filter((r) => r.routedOk).length}/${results.length}`, `behaviour ${results.filter((r) => r.checks.every((k: Check) => k.ok)).length}/${results.length} turns pass`].join("\n");
log("\n" + report);
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const md = [`# ${label}`, "", `${new Date().toISOString()} · model ${db.getSetting("model") ?? "(provider default)"}`, "", "```", report, "```", "",
  "| turn | message | result | expected | got |", "|---|---|---|---|---|",
  ...results.map((r) => {
    const bad = r.checks.filter((k: Check) => !k.ok);
    const c = CASES.find((c) => c.id === r.id.split("+")[0])!;
    const text = r.id.includes("+") ? c.then![Number(r.id.split("+")[1]) - 1] : c.text;
    return `| ${r.id} | ${cell(text)} | ${bad.length ? "✗ " + bad.map((k: Check) => k.name).join(", ") : "✓"} | ${cell(bad.map((k: Check) => k.want).join("; ") || r.checks.filter((k: Check) => !["no error", "replied", "tool calls"].includes(k.name)).map((k: Check) => k.want).join("; "))} | ${cell(bad.map((k: Check) => k.got).join("; ") || r.reply.slice(0, 80))} |`;
  })].join("\n");
writeFileSync(join(import.meta.dir, "results", `${label}.md`), md + "\n");
log(`report: bench/results/${label}.md`);
writeFileSync(join(import.meta.dir, "results", `${label}.json`), JSON.stringify({ label, at: new Date().toISOString(), report, results }, null, 2));
server.stop(true);
process.exit(results.every((r) => r.checks.every((k: Check) => k.ok)) ? 0 : 1);
