import type { Subprocess } from "bun";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PlanStep } from "../db";
import { cleanEnv, cliOutput, dataUrl, findCli, lines, stop, tail, toolLabel } from "./proc";
import { TOOL_WAIT_MS, type AgentResult, type AgentTurn, type Engine, type EngineModel, type EngineStatus } from "./types";

// ---- Claude Code over its stream-json control protocol (the Claude Agent SDK's wire protocol), as T3 Code runs it ----
// One `claude` process per Gork session, kept warm between turns and resumed with --resume when it had to restart.
// Gork's tools come in over MCP (HTTP, loopback); the CLI's own tools are off unless the skill may use them.

const IDLE_MS = 15 * 60_000;
const MAX_LIVE = 6; // live processes; the least recently used one goes first

export const CLAUDE_MODELS: EngineModel[] = [
  { id: "opus", name: "Claude Opus", vision: true },
  { id: "sonnet", name: "Claude Sonnet", vision: true },
  { id: "haiku", name: "Claude Haiku", vision: true },
];

type Turn = { t: AgentTurn; done: (r: AgentResult) => void; steps: Map<string, { name: string; input: unknown }>; text: boolean };
type Proc = {
  child: Subprocess<"pipe", "pipe", "pipe">;
  sig: string;
  session?: string;
  turn?: Turn;
  ready: Promise<void>;
  used: number;
  idle?: ReturnType<typeof setTimeout>;
  dead: boolean;
  stderr: () => string;
  pending: Map<string, (r: any) => void>;
  /** A message went in: the session has context now. */
  sent?: boolean;
};

export function claudeEngine(opts: { bin?: string } = {}): Engine {
  const procs = new Map<string, Proc>();
  const path = () => opts.bin ?? findCli("claude", "GORK_CLAUDE_PATH");
  let status: { at: number; s: EngineStatus } | undefined;
  let modelList: { at: number; list: EngineModel[] } | undefined;

  const send = (p: Proc, o: object) => {
    if (p.dead) return;
    try {
      p.child.stdin.write(JSON.stringify(o) + "\n");
      p.child.stdin.flush();
    } catch {}
  };
  let reqs = 0;
  const control = (p: Proc, request: object, timeoutMs = 30_000) =>
    new Promise<any>((resolve) => {
      const id = `gork-${++reqs}`;
      const t = setTimeout(() => (p.pending.delete(id), resolve(null)), timeoutMs);
      p.pending.set(id, (r) => (clearTimeout(t), resolve(r)));
      send(p, { type: "control_request", request_id: id, request });
    });

  function kill(key: string) {
    const p = procs.get(key);
    if (!p) return;
    procs.delete(key);
    p.dead = true;
    clearTimeout(p.idle);
    stop(p.child);
  }

  function start(key: string, t: AgentTurn, sig: string, bin: string, resume?: string): Proc {
    // Room for one more: stop the least recently used idle process.
    while (procs.size >= MAX_LIVE) {
      const idle = [...procs.entries()].filter(([, p]) => !p.turn).sort((a, b) => a[1].used - b[1].used)[0];
      if (!idle) break;
      kill(idle[0]);
    }
    const args = [
      "--output-format", "stream-json", "--input-format", "stream-json", "--verbose", "--include-partial-messages",
      "--permission-prompt-tool", "stdio", "--model", t.model,
      "--mcp-config", JSON.stringify({ mcpServers: { gork: { type: "http", url: t.mcpUrl, timeout: TOOL_WAIT_MS } } }), "--strict-mcp-config",
      "--setting-sources", "", "--append-system-prompt", t.system,
      ...(t.native
        ? ["--tools", "default", "--allowedTools", "mcp__gork__*", ...(t.auto ? ["--permission-mode", "bypassPermissions", "--allow-dangerously-skip-permissions"] : [])]
        : ["--tools", "", "--allowedTools", "mcp__gork__*"]),
      ...(resume ? ["--resume", resume] : []),
    ];
    const child = Bun.spawn([bin, ...args], { cwd: t.cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe", env: cleanEnv({ CLAUDE_CODE_ENTRYPOINT: "sdk-ts", MCP_TOOL_TIMEOUT: `${TOOL_WAIT_MS}`, CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: `${TOOL_WAIT_MS}` }) });
    const p: Proc = { child, sig, session: resume, ready: Promise.resolve(), used: Date.now(), dead: false, stderr: tail(child.stderr), pending: new Map() };
    procs.set(key, p);
    void read(key, p);
    void child.exited.then(() => {
      p.dead = true;
      if (procs.get(key) === p) procs.delete(key);
      for (const r of p.pending.values()) r(null);
      p.pending.clear();
      if (p.turn) finish(p, { error: signInHint(p.stderr()) ?? `Claude Code stopped unexpectedly${p.stderr() ? `: ${p.stderr().split("\n").slice(-3).join(" ").slice(0, 300)}` : ""}` });
    });
    p.ready = control(p, { subtype: "initialize" }).then((r) => {
      const list = parseClaudeModels(r?.models);
      if (list.length) modelList = { at: Date.now(), list };
    });
    return p;
  }

  async function fetchModels(bin: string): Promise<EngineModel[]> {
    let child: Subprocess<"pipe", "pipe", "pipe"> | undefined;
    try {
      child = Bun.spawn(
        [bin, "--output-format", "stream-json", "--input-format", "stream-json", "--verbose", "--setting-sources", ""],
        { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: cleanEnv({ CLAUDE_CODE_ENTRYPOINT: "sdk-ts" }) },
      );
      child.stdin.write(JSON.stringify({ type: "control_request", request_id: "gork-models", request: { subtype: "initialize" } }) + "\n");
      child.stdin.flush();
      const timer = setTimeout(() => child && stop(child, 500), 10_000);
      try {
        for await (const line of lines(child.stdout)) {
          let m: any;
          try {
            m = JSON.parse(line);
          } catch {
            continue;
          }
          if (m.type === "control_response" && m.response?.request_id === "gork-models") {
            return parseClaudeModels(m.response?.response?.models);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {} finally {
      if (child) stop(child, 500);
    }
    return [];
  }

  function finish(p: Proc, r: AgentResult) {
    const turn = p.turn;
    if (!turn) return;
    p.turn = undefined;
    p.used = Date.now();
    clearTimeout(p.idle);
    if (!p.dead) (p.idle = setTimeout(() => [...procs.entries()].forEach(([k, x]) => x === p && kill(k)), IDLE_MS)).unref?.();
    turn.done({ resume: p.session, ...r });
  }

  async function read(key: string, p: Proc) {
    try {
      for await (const line of lines(p.child.stdout)) {
        let m: any;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        await onMessage(p, m);
      }
    } catch {}
  }

  async function onMessage(p: Proc, m: any) {
    const turn = p.turn;
    if (m.type === "control_response") {
      const id = m.response?.request_id;
      p.pending.get(id)?.(m.response);
      p.pending.delete(id);
      return;
    }
    if (m.type === "control_request") {
      const req = m.request ?? {};
      if (req.subtype === "can_use_tool") {
        const allow = await canUse(p, String(req.tool_name ?? ""), req.input);
        send(p, { type: "control_response", response: { subtype: "success", request_id: m.request_id, response: allow ? { behavior: "allow", updatedInput: req.input ?? {} } : { behavior: "deny", message: "The user didn't allow this." } } });
      } else send(p, { type: "control_response", response: { subtype: "error", request_id: m.request_id, error: `Not supported: ${req.subtype}` } });
      return;
    }
    if (m.session_id && m.type === "system" && m.subtype === "init") p.session = m.session_id;
    if (!turn) return;
    const t = turn.t;
    if (m.type === "stream_event") {
      const ev = m.event ?? {};
      if (m.parent_tool_use_id) return; // a sub-agent's stream
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
        if (!turn.text) (turn.text = true), t.mark?.("model.first_text");
        t.onEvent({ text: ev.delta.text });
      } else if (ev.type === "content_block_start" && ev.content_block?.type === "text" && turn.text) t.onEvent({ text: "\n\n" }); // a new block after tools
      return;
    }
    if (m.type === "assistant" && !m.parent_tool_use_id) {
      for (const b of m.message?.content ?? []) {
        if (b.type !== "tool_use" || String(b.name).startsWith("mcp__gork__")) continue;
        if (b.name === "TodoWrite") {
          const plan = todos(b.input);
          if (plan) t.onEvent({ plan });
          continue;
        }
        turn.steps.set(b.id, { name: b.name, input: b.input });
        t.onEvent({ step: { id: b.id, ...toolLabel(b.name, b.input), status: "running" } });
      }
      return;
    }
    if (m.type === "user" && !m.parent_tool_use_id) {
      for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
        const s = b.type === "tool_result" ? turn.steps.get(b.tool_use_id) : undefined;
        if (s) t.onEvent({ step: { id: b.tool_use_id, ...toolLabel(s.name, s.input), status: b.is_error ? "error" : "done" } });
      }
      return;
    }
    if (m.type === "result") {
      if (m.session_id) p.session = m.session_id;
      if (t.signal.aborted) return finish(p, { stopped: true });
      if (m.is_error || (m.subtype && m.subtype !== "success")) {
        const said = typeof m.result === "string" ? m.result : Array.isArray(m.errors) ? m.errors.join("; ") : m.subtype;
        return finish(p, { error: signInHint(said) ?? `Claude Code: ${String(said ?? "the turn failed").slice(0, 300)}` });
      }
      return finish(p, {});
    }
  }

  async function canUse(p: Proc, tool: string, input: unknown): Promise<boolean> {
    if (tool.startsWith("mcp__gork__")) return true; // Gork's tools ask for themselves
    const t = p.turn?.t;
    if (!t || !t.native) return false;
    if (t.auto) return true;
    const { label, detail } = toolLabel(tool, input);
    return t.permission({ tool: label, detail: detail || JSON.stringify(input ?? {}).slice(0, 300) });
  }

  return {
    id: "claude-code",
    name: "Claude Code",
    async probe(force) {
      if (!force && status && Date.now() - status.at < 60_000) return status.s;
      const bin = path();
      if (!bin) return (status = { at: Date.now(), s: { installed: false, error: "Claude Code isn't installed on the server." } }).s;
      const version = (await cliOutput(bin, ["--version"], { force }))?.match(/[\d.]+/)?.[0];
      if (!version) return (status = { at: Date.now(), s: { installed: true, path: bin, flaky: true, error: "Claude Code didn't answer." } }).s;
      let signedIn: boolean | undefined;
      try {
        const p = Bun.spawn([bin, "auth", "status"], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: cleanEnv() });
        const timer = setTimeout(() => p.kill(), 10_000);
        const out = await new Response(p.stdout).text();
        clearTimeout(timer);
        signedIn = !!JSON.parse(out).loggedIn;
      } catch {}
      return (status = { at: Date.now(), s: { installed: true, version, signedIn, path: bin, ...(signedIn === false ? { error: "Claude Code isn't signed in on the server." } : signedIn === undefined ? { flaky: true, error: "Couldn't check whether Claude Code is signed in." } : {}) } }).s;
    },
    async models() {
      if (modelList && Date.now() - modelList.at < 60 * 60_000) return modelList.list;
      const bin = path();
      if (!bin) return CLAUDE_MODELS;
      const list = await fetchModels(bin);
      if (list.length) {
        modelList = { at: Date.now(), list };
        return list;
      }
      return CLAUDE_MODELS;
    },
    async run(t) {
      const bin = path();
      if (!bin) return { error: "Claude Code isn't installed on the server." };
      const sig = JSON.stringify([t.model, t.native, t.auto, t.system, t.mcpUrl, t.cwd]);
      let p = procs.get(t.key);
      if (p && (p.dead || p.sig !== sig)) {
        const session = p.session;
        kill(t.key);
        p = start(t.key, t, sig, bin, session ?? t.resume);
      } else if (!p) p = start(t.key, t, sig, bin, t.resume);
      if (p.turn) return { error: "Claude Code is still busy with another reply in this chat." };
      clearTimeout(p.idle);
      const proc = p;
      t.mark?.("agent.session", { engine: "claude-code", warm: !!proc.session });
      return new Promise<AgentResult>((resolve) => {
        proc.turn = { t, done: resolve, steps: new Map(), text: false };
        const onAbort = () => {
          void control(proc, { subtype: "interrupt" }, 5000);
          // If it doesn't settle, stop the process; the next turn resumes the session.
          setTimeout(() => proc.turn?.t === t && (finish(proc, { stopped: true }), [...procs.entries()].forEach(([k, x]) => x === proc && kill(k))), 8000);
        };
        if (t.signal.aborted) return finish(proc, { stopped: true });
        t.signal.addEventListener("abort", onAbort, { once: true });
        const content: object[] = [{ type: "text", text: !proc.session && !proc.sent && t.seed ? `${t.seed}\n\n${t.prompt}` : t.prompt }];
        proc.sent = true;
        for (const url of t.images ?? []) {
          const d = dataUrl(url);
          if (d) content.push({ type: "image", source: { type: "base64", media_type: d.mime, data: d.data } });
        }
        void proc.ready.then(() => send(proc, { type: "user", session_id: proc.session ?? "", parent_tool_use_id: null, message: { role: "user", content } }));
      });
    },
    forget: kill,
    async erase(key, _session, cwd) {
      const p = procs.get(key);
      kill(key);
      await p?.child.exited; // it writes the transcript until it's gone
      // Its transcripts: a folder named after the working folder, which is this session's alone.
      rmSync(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-")), { recursive: true, force: true });
    },
    async shutdown() {
      for (const k of [...procs.keys()]) kill(k);
    },
  };
}

/** Claude Code's todo list as Gork's checklist. */
function todos(input: any): PlanStep[] | null {
  const list = Array.isArray(input?.todos) ? input.todos : null;
  if (!list) return null;
  return list.slice(0, 12).map((x: any) => ({ title: String(x?.content ?? x?.activeForm ?? "").slice(0, 80), status: x?.status === "completed" ? "done" : x?.status === "in_progress" ? "doing" : "pending" })).filter((x: PlanStep) => x.title);
}

function parseClaudeModels(raw: unknown): EngineModel[] {
  if (!Array.isArray(raw)) return [];
  const out: EngineModel[] = [];
  const seen = new Set<string>();
  for (const m of raw) {
    const id = typeof m?.value === "string" ? m.value.trim() : "";
    if (!id || id === "default" || seen.has(id)) continue;
    seen.add(id);
    const label = typeof m?.displayName === "string" && m.displayName.trim() ? m.displayName.trim() : id;
    const name = /^claude\b/i.test(label) ? label : `Claude ${label}`;
    out.push({ id, name, vision: true });
  }
  return out;
}

function signInHint(text: string | undefined): string | undefined {
  return text && /not logged in|please run \/login|invalid api key|authentication|oauth token/i.test(text) ? "Claude Code isn't signed in on the server. Gork's Settings page says how." : undefined;
}
