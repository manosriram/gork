import type { Subprocess } from "bun";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PlanStep } from "../db";
import { cleanEnv, cliOutput, dataUrl, findCli, lines, stop, tail, toolLabel } from "./proc";
import type { AgentResult, AgentTurn, Engine, EngineModel, EngineStatus } from "./types";

// ---- Antigravity (`agy acp`) over the Agent Client Protocol: JSON-RPC 2.0 over stdio, as T3 Code runs it ----
// One `agy acp` process serves every Gork session (one ACP session each). Gork's tools go in as an HTTP MCP server on
// session/new; the system prompt through Antigravity's `_meta.antigravity.systemPrompt.append`. Skills that may not use
// the CLI's own tools run in a second, sandboxed process, and their permission asks are refused.

const IDLE_MS = 15 * 60_000;

type Live = { id: string; model?: string; sig: string };
type Running = { t: AgentTurn; done: (r: AgentResult) => void; tools: Map<string, string>; hidden: Set<string>; text: boolean };
type Proc = {
  child: Subprocess<"pipe", "pipe", "pipe">;
  pending: Map<number, (m: any) => void>;
  init: Promise<any>;
  caps: any;
  dead: boolean;
  stderr: () => string;
  idle?: ReturnType<typeof setTimeout>;
};

export function acpEngine(opts: { bin?: string; args?: string[] } = {}): Engine {
  const path = () => opts.bin ?? findCli("agy", "GORK_AGY_PATH");
  const procs = new Map<string, Proc>(); // "sandbox" | "open"
  const sessions = new Map<string, Live>(); // Gork session key → ACP session
  const running = new Map<string, Running>(); // ACP session id → the turn in it
  let status: { at: number; s: EngineStatus } | undefined;
  let modelList: { at: number; list: EngineModel[] } | undefined;
  let nextId = 0;

  const write = (p: Proc, o: object) => {
    if (p.dead) return;
    try {
      p.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
      p.child.stdin.flush();
    } catch {}
  };
  const request = (p: Proc, method: string, params: object, timeoutMs = 120_000) =>
    new Promise<any>((resolve) => {
      if (p.dead) return resolve({ error: { message: "Antigravity stopped" } });
      const id = ++nextId;
      const t = setTimeout(() => (p.pending.delete(id), resolve({ error: { message: `${method} took too long` } })), timeoutMs);
      p.pending.set(id, (m) => (clearTimeout(t), resolve(m)));
      write(p, { id, method, params });
    });

  function proc(sandbox: boolean, bin: string): Proc {
    const kind = sandbox ? "sandbox" : "open";
    const have = procs.get(kind);
    if (have && !have.dead) return have;
    const child = Bun.spawn([bin, "acp", ...(sandbox ? ["--sandbox"] : []), ...(opts.args ?? [])], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: cleanEnv() });
    const p: Proc = { child, pending: new Map(), init: Promise.resolve(), caps: {}, dead: false, stderr: tail(child.stderr) };
    procs.set(kind, p);
    void (async () => {
      for await (const line of lines(child.stdout)) {
        let m: any;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.id !== undefined && m.method === undefined) {
          p.pending.get(m.id)?.(m);
          p.pending.delete(m.id);
        } else if (m.method) void onRequest(p, m);
      }
    })().catch(() => {});
    void child.exited.then(() => {
      p.dead = true;
      if (procs.get(kind) === p) procs.delete(kind);
      for (const [key, s] of sessions) if (s.sig.startsWith(kind)) sessions.delete(key);
      for (const r of p.pending.values()) r({ error: { message: `Antigravity stopped${p.stderr() ? `: ${p.stderr().split("\n").slice(-2).join(" ").slice(0, 300)}` : ""}` } });
      p.pending.clear();
    });
    p.init = request(p, "initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "gork", version: "1" } }, 30_000).then((r) => {
      p.caps = r.result?.agentCapabilities ?? {};
      return r;
    });
    return p;
  }

  async function onRequest(p: Proc, m: any) {
    if (m.method === "session/update") {
      const run = running.get(m.params?.sessionId);
      if (run) onUpdate(run, m.params.update ?? {});
      return;
    }
    if (m.id === undefined) return; // other notifications
    if (m.method === "session/request_permission") {
      const run = running.get(m.params?.sessionId);
      const options: any[] = m.params?.options ?? [];
      const pick = (kind: RegExp) => options.find((o) => kind.test(String(o.kind)))?.optionId;
      const call = m.params?.toolCall ?? {};
      const ours = call.name === "call_mcp_tool" && isGork(call.args?.ServerName ?? call.rawInput?.ServerName);
      let allow = false;
      if (ours) allow = true; // Gork's tools ask for themselves
      else if (run?.t.native) {
        const { label, detail } = toolLabel(String(call.name ?? call.title ?? "tool"), call.args ?? call.rawInput);
        allow = run.t.auto || (await run.t.permission({ tool: call.title || label, detail: detail || JSON.stringify(call.args ?? call.rawInput ?? {}).slice(0, 300) }));
      }
      const optionId = allow ? pick(/^allow_once$/) ?? pick(/^allow/) : pick(/^reject_once$/) ?? pick(/^reject/);
      write(p, { id: m.id, result: { outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" } } });
      return;
    }
    write(p, { id: m.id, error: { code: -32601, message: `Not supported: ${m.method}` } }); // fs/*, terminal/*: not offered
  }

  function onUpdate(run: Running, u: any) {
    const t = run.t;
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        if (u.content?.type === "text" && u.content.text) {
          if (!run.text) (run.text = true), t.mark?.("model.first_text");
          t.onEvent({ text: u.content.text });
        }
        return;
      case "tool_call":
      case "tool_call_update": {
        const name = String(u.name ?? run.tools.get(u.toolCallId) ?? "");
        const input = u.args ?? u.rawInput;
        // Gork's own tools show as Gork's steps; agy also reads its MCP tool schemas from disk first, which is plumbing.
        if ((name === "call_mcp_tool" && isGork(input?.ServerName)) || /antigravity-cli\/mcp\//.test(JSON.stringify(input ?? u.locations ?? u.title ?? ""))) {
          run.tools.set(u.toolCallId, "");
          run.hidden.add(u.toolCallId);
          return;
        }
        if (run.hidden.has(u.toolCallId)) return;
        if (!name && !u.title) return;
        run.tools.set(u.toolCallId, name);
        const status = u.status === "completed" ? "done" : u.status === "failed" ? "error" : "running";
        const l = toolLabel(name || u.title, u.args ?? u.rawInput);
        t.onEvent({ step: { id: String(u.toolCallId), label: l.label, detail: l.detail || u.title, status } });
        return;
      }
      case "plan": {
        const plan: PlanStep[] = (u.entries ?? []).slice(0, 12).map((e: any) => ({ title: String(e.content ?? "").slice(0, 80), status: e.status === "completed" ? "done" : e.status === "in_progress" ? "doing" : "pending" })).filter((s: PlanStep) => s.title);
        if (plan.length) t.onEvent({ plan });
        return;
      }
    }
  }

  async function fetchModels(bin: string): Promise<{ list: EngineModel[]; signedIn?: boolean; error?: string }> {
    try {
      const p = Bun.spawn([bin, "models"], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: cleanEnv() });
      const timer = setTimeout(() => p.kill(), 30_000);
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
      clearTimeout(timer);
      if (code !== 0) {
        if (/sign in|log in|login|not logged in|authentication/i.test(err)) return { list: [], signedIn: false };
        return { list: [], error: `Antigravity didn't answer${err.trim() ? `: ${err.trim().split("\n").at(-1)!.slice(0, 200)}` : ""}` };
      }
      const list = out
        .split("\n")
        .map((l) => l.split("\t"))
        .filter((c) => c.length >= 2 && /^[\w.-]+$/.test(c[0].trim()))
        .map((c) => ({ id: c[0].trim(), name: c[1].trim(), vision: true }));
      if (list.length) modelList = { at: Date.now(), list };
      return { list, signedIn: true };
    } catch (e) {
      return { list: [], error: `Antigravity didn't start: ${(e as Error).message}` };
    }
  }

  return {
    id: "agy",
    toolLimitMs: 150_000, // it drops a tool call after three minutes
    name: "Antigravity",
    async probe(force) {
      if (!force && status && Date.now() - status.at < 60_000) return status.s;
      const bin = path();
      if (!bin) return (status = { at: Date.now(), s: { installed: false, error: "Antigravity (agy) isn't installed on the server." } }).s;
      const version = (await cliOutput(bin, ["--version"], { force }))?.match(/[\d.]+/)?.[0];
      const acp = await cliOutput(bin, ["acp", "--help"], { force });
      if (acp === null) return (status = { at: Date.now(), s: { installed: true, version, path: bin, error: "This agy has no ACP server (agy acp). Update it." } }).s;
      const { signedIn, error } = await fetchModels(bin);
      return (status = { at: Date.now(), s: { installed: true, version, signedIn, path: bin, ...(signedIn === false ? { error: "Antigravity isn't signed in on the server." } : error ? { flaky: true, error } : {}) } }).s;
    },
    async models() {
      if (modelList && Date.now() - modelList.at < 10_000) return modelList.list; // a check just asked
      const bin = path();
      if (!bin) return [];
      return (await fetchModels(bin)).list;
    },
    async run(t) {
      const bin = path();
      if (!bin) return { error: "Antigravity (agy) isn't installed on the server." };
      const kind = t.native ? "open" : "sandbox";
      const p = proc(!t.native, bin);
      clearTimeout(p.idle);
      const init = await p.init;
      if (init.error) return { error: `Antigravity didn't start: ${init.error.message ?? "no answer"}` };
      const mcpServers = [{ type: "http", name: "gork", url: t.mcpUrl, headers: [] }];
      const sig = `${kind} ${t.system} ${t.mcpUrl} ${t.cwd}`;
      let live = sessions.get(t.key);
      if (live && live.sig !== sig) live = undefined; // instructions changed: a new session (the chat is re-sent)
      if (!live && t.resume && p.caps.loadSession) {
        const r = await request(p, "session/load", { sessionId: t.resume, cwd: t.cwd, mcpServers });
        if (!r.error) live = { id: t.resume, sig };
      }
      let fresh = false;
      if (!live) {
        const r = await request(p, "session/new", { cwd: t.cwd, mcpServers, _meta: { antigravity: { systemPrompt: { append: t.system } } } });
        if (r.error) return { error: authHint(r.error) ?? `Antigravity: ${r.error.message ?? "couldn't start a session"}` };
        live = { id: r.result.sessionId, sig, model: r.result.models?.currentModelId };
        fresh = true;
      }
      sessions.set(t.key, live);
      t.mark?.("agent.session", { engine: "agy", fresh });
      if (t.model && live.model !== t.model) {
        const r = await request(p, "session/set_model", { sessionId: live.id, modelId: t.model });
        if (r.error) return { resume: live.id, error: `Antigravity doesn't offer "${t.model}": ${r.error.message ?? ""}`.trim() };
        live.model = t.model;
      }
      if (running.has(live.id)) return { resume: live.id, error: "Antigravity is still busy with another reply in this chat." };
      const prompt: object[] = [{ type: "text", text: fresh && t.seed ? `${t.seed}\n\n${t.prompt}` : t.prompt }];
      if (p.caps.promptCapabilities?.image)
        for (const url of t.images ?? []) {
          const d = dataUrl(url);
          if (d) prompt.push({ type: "image", data: d.data, mimeType: d.mime });
        }
      const id = live.id;
      return new Promise<AgentResult>((resolve) => {
        const run: Running = { t, done: resolve, tools: new Map(), hidden: new Set(), text: false };
        running.set(id, run);
        const onAbort = () => write(p, { method: "session/cancel", params: { sessionId: id } });
        t.signal.addEventListener("abort", onAbort, { once: true });
        void request(p, "session/prompt", { sessionId: id, prompt }, 60 * 60_000).then((r) => {
          running.delete(id);
          t.signal.removeEventListener("abort", onAbort);
          clearTimeout(p.idle);
          (p.idle = setTimeout(() => {
            if (![...running.keys()].length && procs.get(kind) === p) (procs.delete(kind), stop(p.child));
          }, IDLE_MS)).unref?.();
          if (r.error) return resolve({ resume: id, ...(t.signal.aborted ? { stopped: true } : { error: authHint(r.error) ?? `Antigravity: ${String(r.error.message ?? "the turn failed").slice(0, 300)}` }) });
          const why = r.result?.stopReason;
          if (why === "cancelled" || t.signal.aborted) return resolve({ resume: id, stopped: true });
          if (why === "refusal") return resolve({ resume: id, error: "Antigravity's model refused to answer this." });
          if (why === "max_tokens" || why === "max_turn_requests") return resolve({ resume: id, error: "Antigravity hit its limit for one reply. Ask it to carry on." });
          resolve({ resume: id });
        });
      });
    },
    forget(key) {
      sessions.delete(key);
    },
    async erase(key, session) {
      const id = sessions.get(key)?.id ?? session;
      sessions.delete(key);
      if (!id || !/^[\w-]+$/.test(id)) return;
      // agy has no command to delete a conversation: remove its files (a database, and a folder of notes and artifacts).
      const dir = join(homedir(), ".gemini", "antigravity-cli");
      for (const end of ["", "-wal", "-shm"]) rmSync(join(dir, "conversations", `${id}.db${end}`), { force: true });
      for (const kind of ["brain", "annotations"]) rmSync(join(dir, kind, id), { recursive: true, force: true });
    },
    async shutdown() {
      for (const p of procs.values()) clearTimeout(p.idle), stop(p.child);
      procs.clear();
      sessions.clear();
    },
  };
}

/** Gork's tool server by the name agy gives it: "gork", and "gork_08054fb1" for each further chat in the same process. */
const isGork = (server: unknown) => /^gork(_[0-9a-f]{4,32})?$/.test(String(server ?? ""));

function authHint(e: any): string | undefined {
  const text = `${e?.message ?? ""} ${JSON.stringify(e?.data ?? "")}`;
  return e?.code === -32000 || /auth|log ?in|sign ?in|credential/i.test(text) ? "Antigravity isn't signed in on the server. Gork's Settings page says how." : undefined;
}
