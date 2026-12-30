#!/usr/bin/env bun
// A stand-in for the agent CLIs in tests. One script, three protocols, picked by how it's run:
//   fake-cli.ts serve …        → `opencode serve` (HTTP /api/*, server-sent events)
//   fake-cli.ts acp …          → `agy acp` (ACP: JSON-RPC over stdio)
//   fake-cli.ts --output-format stream-json …  → `claude` (stream-json control protocol)
// What a turn does depends on the prompt:
//   "call:<tool> <json args>"  → calls Gork's tool over MCP and replies "tool said: <result>"
//   "native"                   → asks permission for a shell command and replies "native allowed" / "native denied"
//   "slow"                     → waits until stopped
//   anything else              → replies "turn <n> of <session>: <prompt>"
// FAKE_CLI_LOG, when set, gets one JSON line per spawn ({argv}) and per prompt ({prompt}).
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const log = (o: object) => process.env.FAKE_CLI_LOG && appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify(o) + "\n");
log({ argv });

if (argv[0] === "--version") console.log("2.6.7 (fake)");
else if (argv[0] === "auth") console.log(JSON.stringify({ loggedIn: true }));
else if (argv[0] === "models") console.log("fake-1\tFake One\nfake-2\tFake Two");
else if (argv[0] === "acp" && argv.includes("--help")) console.log("usage: agy acp");
else if (argv[0] === "serve") serve();
else if (argv[0] === "acp") acp();
else claude();

type Act = { text: (s: string) => void; ask: (command: string) => Promise<boolean>; mcp: string; session: string; n: number; signal: AbortSignal };

async function act(prompt: string, a: Act) {
  log({ prompt });
  const last = prompt.split("\n").at(-1) ?? ""; // what the user said; anything before is Gork's context or the chat so far
  const call = /call:(\w+)\s*(\{.*\})?/.exec(last);
  if (call) {
    const r = await fetch(a.mcp, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: call[1], arguments: JSON.parse(call[2] ?? "{}") } }) });
    const j = (await r.json()) as any;
    return a.text(`tool said: ${j.result?.content?.[0]?.text ?? JSON.stringify(j.error ?? j)}`);
  }
  if (last.includes("native")) return a.text((await a.ask("echo hi")) ? "native allowed" : "native denied");
  if (last.includes("raw-tool")) return a.text('<｜DSML｜function_calls>\n<｜DSML｜invoke name="web_fetch">\n<｜DSML｜parameter name="url">https://bbc.co.uk</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>');
  if (last.includes("slow")) {
    await new Promise<void>((resolve) => (a.signal.aborted ? resolve() : a.signal.addEventListener("abort", () => resolve())));
    return a.text("stopped");
  }
  a.text(`turn ${a.n} of ${a.session}: ${last}`);
}

function jsonLines(onLine: (m: any) => void) {
  void (async () => {
    for await (const line of console) {
      try {
        onLine(JSON.parse(line));
      } catch {}
    }
  })();
}
const out = (o: object) => process.stdout.write(JSON.stringify(o) + "\n");

// ---- claude ----
function claude() {
  const arg = (n: string) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const mcp = arg("--mcp-config") ? JSON.parse(arg("--mcp-config")!).mcpServers.gork.url : "";
  const session = argv.includes("--resume") ? arg("--resume")! : `claude-${crypto.randomUUID().slice(0, 8)}`;
  if (session.startsWith("lost")) return console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, errors: [`No conversation found with session ID: ${session}`] }));
  let n = 0;
  let reqs = 0;
  let stop = new AbortController();
  const pending = new Map<string, (r: any) => void>();
  jsonLines(async (m) => {
    if (m.type === "control_request") {
      if (m.request.subtype === "interrupt") stop.abort();
      const response =
        m.request.subtype === "initialize"
          ? {
              models: [
                { value: "default", displayName: "Default" },
                { value: "opus", displayName: "Opus 5.6" },
                { value: "sonnet", displayName: "Sonnet 5.6" },
                { value: "haiku", displayName: "Haiku 5.5" },
              ],
            }
          : {};
      out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response } });
      if (m.request.subtype === "initialize") out({ type: "system", subtype: "init", session_id: session, tools: [] });
      return;
    }
    if (m.type === "control_response") return pending.get(m.response.request_id)?.(m.response.response);
    if (m.type !== "user") return;
    stop = new AbortController();
    const prompt = m.message.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n") + (m.message.content.some((c: any) => c.type === "image") ? " [image]" : "");
    await act(prompt, {
      mcp,
      session,
      n: ++n,
      signal: stop.signal,
      text: (text) => out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, parent_tool_use_id: null }),
      ask: async (command) => {
        const id = `fake-${++reqs}`;
        out({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command } }] }, parent_tool_use_id: null });
        const r = await new Promise<any>((resolve) => {
          pending.set(id, resolve);
          out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command } } });
        });
        out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: r.behavior !== "allow" }] }, parent_tool_use_id: null });
        return r.behavior === "allow";
      },
    });
    out({ type: "result", subtype: "success", is_error: false, session_id: session, result: "" });
  });
}

// ---- agy acp ----
function acp() {
  const sessions = new Map<string, { mcp: string; server: string; n: number; system: string; stop?: AbortController }>();
  let reqs = 1000;
  const pending = new Map<number, (r: any) => void>();
  const sandbox = argv.includes("--sandbox");
  const reply = (id: number, result: object) => out({ jsonrpc: "2.0", id, result });
  jsonLines(async (m) => {
    if (m.id !== undefined && m.method === undefined) return pending.get(m.id)?.(m.result);
    const p = m.params ?? {};
    switch (m.method) {
      case "initialize":
        return reply(m.id, { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, mcpCapabilities: { http: true } } });
      case "session/new": {
        const id = `agy-${sandbox ? "sb" : "open"}-${crypto.randomUUID().slice(0, 8)}`;
        // Like agy: the first chat's tool server keeps its name, later ones get a suffix.
        sessions.set(id, { server: sessions.size ? `gork_${crypto.randomUUID().slice(0, 8)}` : "gork", mcp: p.mcpServers?.[0]?.url, n: 0, system: p._meta?.antigravity?.systemPrompt?.append ?? "" });
        return reply(m.id, { sessionId: id, models: { currentModelId: "fake-1" } });
      }
      case "session/load":
        if (!sessions.has(p.sessionId)) return out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "no such session" } });
        return reply(m.id, {});
      case "session/set_model":
        return reply(m.id, {});
      case "session/cancel":
        return sessions.get(p.sessionId)?.stop?.abort();
      case "session/prompt": {
        const s = sessions.get(p.sessionId)!;
        s.stop = new AbortController();
        const update = (u: object) => out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: p.sessionId, update: u } });
        const prompt = p.prompt.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n") + (p.prompt.some((c: any) => c.type === "image") ? " [image]" : "");
        const permission = (toolCall: object) =>
          new Promise<any>((resolve) => {
            pending.set(++reqs, resolve);
            out({ jsonrpc: "2.0", id: reqs, method: "session/request_permission", params: { sessionId: p.sessionId, toolCall, options: [{ optionId: "yes", kind: "allow_once", name: "Allow" }, { optionId: "no", kind: "reject_once", name: "Deny" }] } });
          }).then((r) => r?.outcome?.optionId === "yes");
        if (prompt.includes("call:")) {
          const mcp = { toolCallId: "mcp1", name: "call_mcp_tool", title: "MCP", args: { ServerName: s.server, ToolName: "x" }, status: "pending" };
          update({ sessionUpdate: "tool_call", ...mcp });
          if (!(await permission(mcp))) return reply(m.id, { stopReason: "end_turn" });
        }
        await act(prompt, {
          mcp: s.mcp,
          session: p.sessionId,
          n: ++s.n,
          signal: s.stop.signal,
          text: (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }),
          ask: async (command) => {
            update({ sessionUpdate: "tool_call", toolCallId: "t1", name: "run_command", title: "Run command", rawInput: { command }, status: "pending" });
            const ok = await permission({ toolCallId: "t1", name: "run_command", title: "Run command", rawInput: { command } });
            update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: ok ? "completed" : "failed" });
            return ok;
          },
        });
        return reply(m.id, { stopReason: s.stop.signal.aborted ? "cancelled" : "end_turn" });
      }
    }
    if (m.id !== undefined) out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "nope" } });
  });
}

// ---- opencode serve ----
function serve() {
  const auth = `Basic ${btoa(`opencode:${process.env.OPENCODE_SERVER_PASSWORD}`)}`;
  const sessions = new Map<string, { dir: string; model: any; n: number; stop?: AbortController }>();
  const mcpChecks = new Map<string, number>(); // dir → GET /api/mcp count (simulates async boot: [] → pending → connected)
  const listeners = new Set<ReadableStreamDefaultController>();
  const asks = new Map<string, (reply: string) => void>();
  const emit = (type: string, data: object) => {
    const chunk = new TextEncoder().encode(`data: ${JSON.stringify({ type, data })}\n\n`);
    for (const c of listeners) c.enqueue(chunk);
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      if (req.headers.get("authorization") !== auth) return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      const path = url.pathname;
      const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as any) : {};
      const dir = decodeURIComponent(req.headers.get("x-opencode-directory") ?? "");
      let m: RegExpExecArray | null;
      if (path === "/api/event") {
        let ctl!: ReadableStreamDefaultController;
        return new Response(new ReadableStream({ start: (c) => void (listeners.add((ctl = c)), c.enqueue(new TextEncoder().encode(`data: {"type":"server.connected","data":{}}\n\n`))), cancel: () => void listeners.delete(ctl) }), { headers: { "content-type": "text/event-stream" } });
      }
      if (path === "/api/model") return Response.json({ data: [{ id: "fake-1", providerID: "opencode-go", name: "Fake One", capabilities: { tools: true, input: ["text", "image"] } }, { id: "other", providerID: "elsewhere", name: "Other" }] });
      if (path === "/api/location/reload") {
        mcpChecks.delete(dir);
        return Response.json({ data: true });
      }
      if (path === "/api/mcp" && req.method === "GET") {
        const seen = (mcpChecks.get(dir) ?? 0) + 1;
        mcpChecks.set(dir, seen);
        if (seen === 1) return Response.json({ data: [] });
        if (seen === 2) return Response.json({ data: [{ name: "gork", status: { status: "pending" } }] });
        return Response.json({ data: [{ name: "gork", status: { status: "connected" } }] });
      }
      if (path === "/api/session" && req.method === "POST") {
        const id = `ses_${crypto.randomUUID().slice(0, 8)}`;
        sessions.set(id, { dir: body.location?.directory ?? dir, model: body.model, n: 0 });
        log({ session: id, agent: body.agent });
        return Response.json({ data: { id } });
      }
      if ((m = /^\/api\/session\/([^/]+)$/.exec(path))) {
        const s = sessions.get(m[1]);
        return s ? Response.json({ data: { id: m[1], model: s.model } }) : Response.json({ message: "not found" }, { status: 404 });
      }
      if ((m = /^\/api\/session\/([^/]+)\/model$/.exec(path))) {
        sessions.get(m[1])!.model = body.model;
        return Response.json({ data: true });
      }
      if ((m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(path))) {
        sessions.get(m[1])?.stop?.abort();
        return Response.json({ data: true });
      }
      if ((m = /^\/api\/session\/[^/]+\/permission\/([^/]+)\/reply$/.exec(path))) {
        asks.get(m[1])?.(body.reply);
        return Response.json({ data: true });
      }
      if ((m = /^\/api\/session\/([^/]+)\/prompt$/.exec(path))) {
        const sid = m[1];
        const s = sessions.get(sid);
        if (!s) return Response.json({ message: "not found" }, { status: 404 });
        if (typeof body.text !== "string") return Response.json({ message: "Missing key text" }, { status: 400 });
        s.stop = new AbortController();
        const config = JSON.parse(readFileSync(join(s.dir, "opencode.json"), "utf8"));
        log({ opencodePrompt: true, mcpReady: (mcpChecks.get(s.dir) ?? 0) >= 3 });
        const prompt = body.text + (body.files?.length ? " [image]" : "");
        void (async () => {
          await act(prompt, {
            mcp: config.mcp.gork.url,
            session: sid,
            n: ++s.n,
            signal: s.stop!.signal,
            text: (delta) => emit("session.text.delta", { sessionID: sid, delta, assistantMessageID: "msg1" }),
            ask: async (command) => {
              emit("session.tool.input.started", { sessionID: sid, id: "call1", name: "bash" });
              emit("session.tool.called", { sessionID: sid, id: "call1", input: { command } });
              const id = `per_${crypto.randomUUID().slice(0, 6)}`;
              const reply = await new Promise<string>((resolve) => {
                asks.set(id, resolve);
                emit("permission.asked", { sessionID: sid, id, permission: "bash", patterns: [command] });
              });
              const ok = reply !== "reject";
              emit(ok ? "session.tool.success" : "session.tool.failed", { sessionID: sid, id: "call1" });
              return ok;
            },
          });
          emit(s.stop!.signal.aborted ? "session.execution.interrupted" : "session.execution.succeeded", { sessionID: sid });
        })();
        return Response.json({ data: { id: "msg_user" } });
      }
      return Response.json({ message: `no route ${path}` }, { status: 404 });
    },
  });
  console.log(`opencode server listening on http://127.0.0.1:${server.port}`);
}
