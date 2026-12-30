import type { Subprocess } from "bun";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlanStep } from "../db";
import { cleanEnv, cliOutput, findCli, lines, stop, tail, toolLabel } from "./proc";
import { TOOL_WAIT_MS, type AgentResult, type AgentTurn, type Engine, type EngineModel, type EngineStatus } from "./types";

// ---- OpenCode through `opencode serve` (its v2 HTTP API, /api/*), as T3 Code runs it ----
// One opencode server for all of Gork, on loopback with its own password. Each Gork session has its own folder holding an
// opencode.json: the `gork` MCP server (that session's token) and a `gork` agent with the bot's instructions and only
// Gork's tools. OpenCode Go's key goes in as OPENCODE_API_KEY, so models come from its "opencode-go" integration.

export const OPENCODE_GO = "opencode-go";
const IDLE_MS = 30 * 60_000;
const MCP_READY_MS = 15_000;

type Server = { child: Subprocess<"ignore", "pipe", "pipe">; url: string; auth: string; key: string | null; dead: boolean; stderr: () => string };

export function opencodeEngine(opts: { bin?: string; apiKey: () => Promise<string | null>; provider?: string; extraConfig?: object; mcpTimeoutMs?: number } = { apiKey: async () => null }): Engine {
  const path = () => opts.bin ?? findCli("opencode", "GORK_OPENCODE_PATH");
  const providerID = opts.provider ?? OPENCODE_GO;
  let server: Promise<Server> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let busy = 0;
  const sessions = new Map<string, string>(); // Gork session key → OpenCode session id
  const written = new Map<string, string>(); // folder → the opencode.json last written there
  let status: { at: number; s: EngineStatus } | undefined;

  async function start(): Promise<Server> {
    const bin = path();
    if (!bin) throw new Error("OpenCode isn't installed on the server.");
    const key = await opts.apiKey();
    const password = crypto.randomUUID();
    const config = { autoupdate: false, share: "disabled", agent: { title: { disable: true } }, ...(opts.extraConfig ?? {}) };
    const child = Bun.spawn([bin, "serve", "--hostname=127.0.0.1", "--port=0"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: cleanEnv({ OPENCODE_SERVER_PASSWORD: password, OPENCODE_CONFIG_CONTENT: JSON.stringify(config), ...(key ? { OPENCODE_API_KEY: key } : {}) }),
    });
    const stderr = tail(child.stderr);
    const url = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("OpenCode's server didn't start in time")), 20_000);
      void (async () => {
        for await (const line of lines(child.stdout)) {
          const m = /listening on (http:\/\/[^\s]+)/i.exec(line);
          if (m) return clearTimeout(t), resolve(m[1].replace(/\/+$/, ""));
        }
        clearTimeout(t);
        reject(new Error(`OpenCode's server stopped${stderr() ? `: ${stderr().split("\n").slice(-2).join(" ").slice(0, 300)}` : ""}`));
      })();
    });
    const s: Server = { child, url, auth: `Basic ${btoa(`opencode:${password}`)}`, key, dead: false, stderr };
    void child.exited.then(() => {
      s.dead = true;
      if (server && current === s) server = undefined;
    });
    current = s;
    return s;
  }
  let current: Server | undefined;

  async function get(): Promise<Server> {
    const key = await opts.apiKey();
    if (current && !current.dead && current.key !== key) {
      // A new OpenCode Go key: start again with it.
      stop(current.child);
      server = undefined;
    }
    if (!server) server = start().catch((e) => ((server = undefined), Promise.reject(e)));
    return server;
  }

  const api = async (s: Server, method: string, path: string, dir: string | undefined, body?: object, signal?: AbortSignal) =>
    fetch(s.url + path, {
      method,
      headers: { authorization: s.auth, "content-type": "application/json", ...(dir ? { "x-opencode-directory": encodeURIComponent(dir) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  const fail = async (r: Response) => {
    const t = await r.text().catch(() => "");
    try {
      return JSON.parse(t).message ?? t;
    } catch {
      return t || `HTTP ${r.status}`;
    }
  };

  /** The session folder's opencode.json: Gork's tools and the bot's instructions. Reloads the folder when it changed. */
  async function configure(s: Server, t: AgentTurn) {
    const tools = t.native ? { "*": true } : { "*": false, "gork_*": true };
    const permission = !t.native ? { "*": "deny", "gork_*": "allow" } : t.auto ? { "*": "allow" } : { "*": "ask", "gork_*": "allow" };
    const json = JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: { gork: { type: "remote", url: t.mcpUrl, enabled: true, oauth: false, timeout: TOOL_WAIT_MS } }, agent: { gork: { mode: "primary", prompt: t.system, tools, permission } } }, null, 2);
    mkdirSync(t.cwd, { recursive: true });
    const file = join(t.cwd, "opencode.json");
    let before = written.get(t.cwd);
    if (before === undefined) try { before = readFileSync(file, "utf8"); } catch {}
    if (before === json) return;
    writeFileSync(file, json);
    written.set(t.cwd, json);
    if (before !== undefined) await api(s, "POST", "/api/location/reload", t.cwd).catch(() => {});
  }

  return {
    id: "opencode",
    name: "OpenCode",
    async probe(force) {
      if (!force && status && Date.now() - status.at < 60_000) return status.s;
      const bin = path();
      if (!bin) return (status = { at: Date.now(), s: { installed: false, error: "OpenCode isn't installed on the server." } }).s;
      const version = (await cliOutput(bin, ["--version"], { force }))?.match(/\d+\.\d+\.\d+/)?.[0];
      if (!version) return (status = { at: Date.now(), s: { installed: true, path: bin, flaky: true, error: "OpenCode didn't answer." } }).s;
      const major = Number(version?.split(".")[0] ?? 0);
      if (major < 2) return (status = { at: Date.now(), s: { installed: true, version, path: bin, error: "Gork needs OpenCode 2 or newer (opencode upgrade)." } }).s;
      // Gork's own OpenCode Go key goes in with the server; without one, a sign-in made with `opencode auth login` counts.
      const signedIn = !!opts.provider || !!(await opts.apiKey()) || !/^\s*$|no authenticated/i.test((await cliOutput(bin, ["auth", "list", "--standalone"], { force: true })) ?? "");
      return (status = { at: Date.now(), s: { installed: true, version, path: bin, signedIn, ...(signedIn ? {} : { error: "OpenCode needs your OpenCode Go key. Add it in Settings." }) } }).s;
    },
    async models() {
      try {
        const s = await get();
        const r = await api(s, "GET", "/api/model", undefined);
        if (!r.ok) return [];
        const data = ((await r.json()) as any).data ?? [];
        return data.filter((m: any) => m.providerID === providerID && m.enabled !== false && m.capabilities?.tools !== false).map((m: any): EngineModel => ({ id: String(m.id), name: String(m.name ?? m.id), vision: (m.capabilities?.input ?? []).includes("image") }));
      } catch {
        return [];
      }
    },
    async run(t) {
      let s: Server;
      try {
        s = await get();
      } catch (e) {
        return { error: (e as Error).message };
      }
      clearTimeout(idle);
      busy++;
      try {
        return await turn(s, t);
      } finally {
        if (!--busy) (idle = setTimeout(() => current && (stop(current.child), (server = undefined)), IDLE_MS)).unref?.();
      }
    },
    forget(key) {
      sessions.delete(key);
    },
    async erase(key, session) {
      const id = sessions.get(key) ?? session;
      sessions.delete(key);
      if (!id) return;
      const s = await get();
      const r = await api(s, "DELETE", `/api/session/${id}`, undefined, undefined, AbortSignal.timeout(15_000));
      if (!r.ok && r.status !== 404) throw new Error(`OpenCode kept session ${id}: ${await fail(r)}`);
    },
    async shutdown() {
      clearTimeout(idle);
      if (current) stop(current.child);
      server = undefined;
    },
  };

  async function turn(s: Server, t: AgentTurn): Promise<AgentResult> {
    await configure(s, t);
    const model = { id: t.model, providerID };
    let id = sessions.get(t.key) ?? t.resume;
    let fresh = false;
    if (id) {
      const r = await api(s, "GET", `/api/session/${id}`, t.cwd).catch(() => null);
      if (!r?.ok) id = undefined;
      else {
        const info = ((await r.json()) as any).data;
        if (info?.model?.id !== model.id || info?.model?.providerID !== providerID) await api(s, "POST", `/api/session/${id}/model`, t.cwd, { model }).catch(() => {});
      }
    }
    if (!id) {
      const r = await api(s, "POST", "/api/session", t.cwd, { agent: "gork", model, location: { directory: t.cwd } });
      if (!r.ok) return { error: `OpenCode couldn't start a session: ${await fail(r)}` };
      id = String(((await r.json()) as any).data.id);
      fresh = true;
    }
    sessions.set(t.key, id);
    t.mark?.("agent.session", { engine: "opencode", fresh });
    const sid = id;

    const mcpErr = await waitForMcp(s, t.cwd, t.signal);
    if (t.signal.aborted) return { resume: sid, stopped: true };
    if (mcpErr) return { resume: sid, error: mcpErr };

    // Events first, then the prompt, so nothing is missed.
    const events = new AbortController();
    const res = await api(s, "GET", "/api/event", t.cwd, undefined, events.signal).catch((e) => e as Error);
    if (res instanceof Error || !res.ok || !res.body) return { resume: sid, error: `OpenCode's event stream didn't open${res instanceof Error ? `: ${res.message}` : ""}` };
    const stream = res.body;
    const result = new Promise<AgentResult>((resolve) => {
      const tools = new Map<string, string>();
      let text = false;
      let lastMessage = "";
      void (async () => {
        try {
          for await (const line of lines(stream)) {
            if (!line.startsWith("data:")) continue;
            let e: any;
            try {
              e = JSON.parse(line.slice(5));
            } catch {
              continue;
            }
            const d = e.data ?? e.properties ?? {};
            if (d.sessionID !== sid) continue;
            switch (e.type) {
              case "session.text.delta":
                if (d.delta) {
                  if (!text) (text = true), t.mark?.("model.first_text");
                  else if (d.assistantMessageID && lastMessage && d.assistantMessageID !== lastMessage) t.onEvent({ text: "\n\n" });
                  lastMessage = d.assistantMessageID ?? lastMessage;
                  t.onEvent({ text: d.delta });
                }
                break;
              case "session.tool.input.started":
                if (d.id && d.name) tools.set(d.id, d.name);
                break;
              case "session.tool.called": {
                const name = tools.get(d.id) ?? d.name ?? "";
                if (!name || name.startsWith("gork_")) break;
                if (name === "todowrite") {
                  const plan = todos(d.input);
                  if (plan) t.onEvent({ plan });
                  break;
                }
                tools.set(d.id, name);
                t.onEvent({ step: { id: d.id, ...toolLabel(name, d.input), status: "running" } });
                break;
              }
              case "session.tool.success":
              case "session.tool.failed": {
                const name = tools.get(d.id);
                if (!name || name.startsWith("gork_") || name === "todowrite") break;
                t.onEvent({ step: { id: d.id, ...toolLabel(name, undefined), status: e.type.endsWith("success") ? "done" : "error" } });
                break;
              }
              case "permission.asked":
              case "session.permission.asked": {
                const ask = d.request ?? d;
                const what = String(ask.permission ?? ask.action ?? "tool");
                const ok = what.startsWith("gork_") || (t.native && (t.auto || (await t.permission({ tool: toolLabel(what, ask.metadata).label, detail: [ask.patterns, ask.resources].flat().filter(Boolean).join(", ").slice(0, 300) }))));
                await api(s, "POST", `/api/session/${sid}/permission/${ask.id}/reply`, t.cwd, { reply: ok ? "once" : "reject" }).catch(() => {});
                break;
              }
              case "session.execution.succeeded":
                return resolve({ resume: sid, ...(t.signal.aborted ? { stopped: true } : {}) });
              case "session.execution.failed":
              case "session.execution.cancelled":
              case "session.execution.interrupted": {
                if (t.signal.aborted || /interrupt|cancel/.test(e.type)) return resolve({ resume: sid, stopped: true });
                const err = d.error ?? {};
                return resolve({ resume: sid, error: keyHint(err) ?? `OpenCode: ${String(err.message ?? "the reply failed").slice(0, 300)}` });
              }
            }
          }
          resolve({ resume: sid, error: t.signal.aborted ? undefined : "OpenCode's event stream ended early", stopped: t.signal.aborted });
        } catch (e) {
          resolve({ resume: sid, ...(t.signal.aborted ? { stopped: true } : { error: `OpenCode: ${(e as Error).message}` }) });
        }
      })();
    });
    const onAbort = () => void api(s, "POST", `/api/session/${sid}/interrupt`, t.cwd).catch(() => {});
    t.signal.addEventListener("abort", onAbort, { once: true });
    const files = (t.images ?? []).map((url, i) => ({ uri: url, mime: /^data:([^;,]+)/.exec(url)?.[1] ?? "image/png", name: `picture-${i + 1}` }));
    const sent = await api(s, "POST", `/api/session/${sid}/prompt`, t.cwd, { text: fresh && t.seed ? `${t.seed}\n\n${t.prompt}` : t.prompt, ...(files.length ? { files } : {}) }).catch((e) => e as Error);
    if (sent instanceof Error || !sent.ok) {
      events.abort();
      t.signal.removeEventListener("abort", onAbort);
      return { resume: sid, error: `OpenCode didn't take the message: ${sent instanceof Error ? sent.message : await fail(sent)}` };
    }
    // Stop pressed before the run began: interrupt now.
    if (t.signal.aborted) onAbort();
    const r = await result;
    events.abort();
    t.signal.removeEventListener("abort", onAbort);
    return r;
  }

  /** Waits until OpenCode's location has connected Gork's MCP server (and listed its tools). */
  async function waitForMcp(s: Server, dir: string, signal: AbortSignal): Promise<string | null> {
    const deadline = Date.now() + (opts.mcpTimeoutMs ?? MCP_READY_MS);
    let retried = false;
    while (!signal.aborted) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return "OpenCode didn't connect to Gork's tools in time.";
      const reqSignal = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
      const r = await api(s, "GET", "/api/mcp", dir, undefined, reqSignal).catch(() => null);
      if (signal.aborted) return null;
      if (r?.status === 404) return null; // older or custom build without /api/mcp
      if (r?.ok) {
        const m = mcpState(await r.json().catch(() => null));
        if (m?.state === "connected") return null;
        if (m && (m.state === "failed" || m.state === "disabled" || m.state === "needs_auth")) {
          if (m.state === "failed" && !retried) {
            retried = true;
            const left = deadline - Date.now();
            if (left > 0) await api(s, "POST", "/api/experimental/mcp/gork/connect", dir, undefined, AbortSignal.any([signal, AbortSignal.timeout(left)])).catch(() => {});
          } else {
            return `OpenCode couldn't connect to Gork's tools${m.error ? `: ${m.error}` : ` (${m.state})`}`;
          }
        }
      }
      if (Date.now() >= deadline) return "OpenCode didn't connect to Gork's tools in time.";
      await sleep(Math.min(50, Math.max(1, deadline - Date.now())), signal);
    }
    return null;
  }
}

function mcpState(body: any): { state: string; error?: string } | null {
  const data = body?.data ?? body;
  if (Array.isArray(data)) {
    const gork = data.find((x: any) => x?.name === "gork");
    if (!gork) return null;
    const st = gork.status;
    if (typeof st === "string") return { state: st };
    if (st && typeof st.status === "string") return { state: st.status, error: typeof st.error === "string" ? st.error : undefined };
    return null;
  }
  if (data && typeof data === "object" && "gork" in data) {
    const gork = data.gork;
    if (typeof gork === "string") return { state: gork };
    if (gork && typeof gork.status === "string") return { state: gork.status, error: typeof gork.error === "string" ? gork.error : undefined };
  }
  return null;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const onAbort = () => (clearTimeout(t), resolve());
    const t = setTimeout(() => (signal.removeEventListener("abort", onAbort), resolve()), ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

function todos(input: any): PlanStep[] | null {
  const list = Array.isArray(input?.todos) ? input.todos : null;
  if (!list) return null;
  return list.slice(0, 12).map((x: any) => ({ title: String(x?.content ?? "").slice(0, 80), status: x?.status === "completed" ? "done" : x?.status === "in_progress" ? "doing" : "pending" })).filter((x: PlanStep) => x.title);
}

function keyHint(err: any): string | undefined {
  const text = `${err.type ?? ""} ${err.message ?? ""}`;
  if (/free-limit|FreeUsageLimit/i.test(text)) return "OpenCode's free limit is used up. Add an OpenCode Go key in Settings.";
  if (/401|403|unauthori|api key|credential/i.test(text)) return "OpenCode rejected the OpenCode Go key. Check it in Settings.";
  return undefined;
}
