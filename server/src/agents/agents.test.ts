import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, type Db } from "../db";
import { hasRawToolMarkup } from "../agent";
import { acpEngine } from "./acp";
import { claudeEngine } from "./claude";
import { attach, dropToken, handleMcp, setMcpBase, tokenFor } from "./mcpserve";
import { opencodeEngine } from "./opencode";
import { engineFor, parseModel, setupEngines, shutdownEngines } from "./registry";

// The three engines, each driven through a real server (createServer) against fake-cli.ts, which speaks the CLI's protocol
// and calls Gork's tools back over MCP the way the real CLIs do.

const FAKE = join(import.meta.dir, "fakes", "fake-cli.ts");
const LOG = join(mkdtempSync(join(tmpdir(), "gork-fake-cli-")), "log.jsonl");
process.env.FAKE_CLI_LOG = LOG;
const logged = () => readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("model ids name their CLI; plain ids are OpenCode Go's", () => {
  expect(parseModel("claude-code:opus")).toEqual({ cli: "claude-code", id: "opus" });
  expect(parseModel("agy:gemini-4-neon-low")).toEqual({ cli: "agy", id: "gemini-4-neon-low" });
  expect(parseModel("kimi-k3")).toEqual({ id: "kimi-k3" });
  expect(parseModel("other:thing")).toEqual({ id: "other:thing" });
});

describe("Gork's MCP endpoint", () => {
  const box = { tools: [{ type: "function" as const, function: { name: "echo", description: "Says it back", parameters: { type: "object", properties: { s: { type: "string" } } } } }], call: async (_n: string, args: string) => ({ text: `got ${JSON.parse(args).s}` }) };
  const rpc = (token: string, body: object, ip = "127.0.0.1") => handleMcp(new Request("http://x/mcp", { method: "POST", body: JSON.stringify(body) }), token, ip);

  test("lists and runs the turn's tools, for this machine only", async () => {
    const token = tokenFor("t-mcp");
    const detach = attach("t-mcp", box);
    expect(((await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json()) as any).result.serverInfo.name).toBe("gork");
    const list = (await (await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as any;
    expect(list.result.tools).toEqual([{ name: "echo", description: "Says it back", inputSchema: { type: "object", properties: { s: { type: "string" } } } }]);
    const call = (await (await rpc(token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { s: "hi" } } })).json()) as any;
    expect(call.result.content).toEqual([{ type: "text", text: "got hi" }]);
    expect((await rpc(token, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await rpc(token, { jsonrpc: "2.0", id: 4, method: "tools/list" }, "192.168.1.9")).status).toBe(403);
    expect((await rpc("nope", { jsonrpc: "2.0", id: 5, method: "tools/list" })).status).toBe(404);

    detach(); // between turns the tools are listed, but calls fail
    const late = (await (await rpc(token, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "echo", arguments: { s: "hi" } } })).json()) as any;
    expect(late.result.isError).toBe(true);
    dropToken("t-mcp");
    expect((await rpc(token, { jsonrpc: "2.0", id: 7, method: "tools/list" })).status).toBe(404);
  });
});

type Reply = { text: string; steps: any[]; error?: string; shells: any[] };

describe("replies on agent CLIs", () => {
  let db: Db;
  let srv: { url: URL; stop: (force?: boolean) => unknown };
  const base = () => srv.url.toString().replace(/\/$/, "");

  beforeAll(async () => {
    process.env.GORK_DATA = mkdtempSync(join(tmpdir(), "gork-agents-"));
    setupEngines({ engines: [opencodeEngine({ bin: FAKE, apiKey: async () => null }), claudeEngine({ bin: FAKE }), acpEngine({ bin: FAKE })] });
    const { createServer } = await import("../main");
    db = openDb(":memory:", { starters: true });
    srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false }) as any;
  });
  afterAll(async () => {
    await shutdownEngines();
    srv.stop(true);
    setMcpBase("");
    setupEngines({ engines: undefined });
    rmSync(process.env.GORK_DATA!, { recursive: true, force: true });
  });

  const bot = (patch: object) => db.updateBot("gork", patch as any);
  const chat = () => db.createConversation("gork").id;
  /** Sends a message and reads the reply's events. `approve` answers approval cards as they come. */
  async function ask(conversation: number, content: string, approve?: boolean): Promise<Reply> {
    const r = await fetch(`${base()}/api/conversations/${conversation}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }) });
    expect(r.status).toBe(200);
    const out: Reply = { text: "", steps: [], shells: [] };
    for (const line of (await r.text()).split("\n")) {
      if (!line.startsWith("data:")) continue;
      const e = JSON.parse(line.slice(5));
      if (e.delta) out.text += e.delta;
      if (e.step) out.steps.push(e.step);
      if (e.shell) out.shells.push(e.shell);
      if (e.error) out.error = e.error;
    }
    return out;
  }
  /** Like ask, but answers the first approval card that shows up. */
  async function askApproving(conversation: number, content: string, approve: boolean): Promise<Reply> {
    const reply = ask(conversation, content);
    for (let i = 0; i < 100; i++) {
      const list = (await (await fetch(`${base()}/api/approvals`)).json()) as any[];
      const card = list.find((a) => a.conversation_id === conversation);
      if (card) {
        await fetch(`${base()}/api/approvals/${card.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approve }) });
        break;
      }
      await Bun.sleep(50);
    }
    return reply;
  }

  for (const [engine, model] of [["claude-code", "claude-code:sonnet"], ["agy", "agy:fake-2"], ["opencode", "fake-1"]] as const) {
    test(`${engine}: Gork's tools over MCP, a kept session, and the CLI's own tools only when allowed`, async () => {
      bot({ model, native_tools: false, auto_mode: false });
      expect(engineFor(model).engine.id).toBe(engine);

      const c = chat();
      const saved = await ask(c, 'call:remember {"fact":"The user likes oak trees."}');
      expect(saved.error).toBeUndefined();
      expect(saved.text).toMatch(/^tool said: Saved as #\d+\.$/);
      expect(saved.steps.some((s) => /Remember/.test(s.label))).toBe(true); // Gork's own step, not the CLI's
      const session = db.agentSession(c);
      expect(session?.engine).toBe(engine);

      // A second chat beside the first one: agy calls its tool server "gork_1a2b3c4d" there.
      const second = await ask(chat(), 'call:remember {"fact":"The user likes elm trees."}');
      expect(second.text).toMatch(/^tool said: Saved as/);
      expect(second.steps.map((s) => s.label).filter((l) => !/Remember|Saved/i.test(l))).toEqual([]);

      const again = await ask(c, "hello");
      expect(again.text).toBe(`turn 2 of ${session!.id}: hello`);
      expect(db.messages(c).filter((m) => m.role === "assistant").at(-1)?.content).toBe(again.text);

      // Its own tools are off: asks are refused without a card.
      expect((await ask(c, "native")).text).toBe("native denied");
      // On, with auto mode: allowed.
      bot({ native_tools: true, auto_mode: true });
      expect((await ask(c, "native")).text).toBe("native allowed");
      // On, without auto mode: the user decides on an approval card.
      bot({ auto_mode: false });
      const yes = await askApproving(c, "native", true);
      expect(yes.text).toBe("native allowed");
      expect(yes.shells.at(-1)?.status).toBe("done");
      expect((await askApproving(c, "native", false)).text).toBe("native denied");
      bot({ native_tools: false });
    }, 30_000);
  }

  test("a CLI that restarted picks the chat back up: resumed where it can, else re-told the chat", async () => {
    bot({ model: "claude-code:sonnet", native_tools: false, auto_mode: false });
    const c = chat();
    await ask(c, "the password is swordfish");
    const first = db.agentSession(c)!;
    await shutdownEngines();
    const back = await ask(c, "what was it?");
    expect(back.text).toBe(`turn 1 of ${first.id}: what was it?`); // --resume with the same session
    expect(logged().some((l) => l.argv?.includes("--resume") && l.argv.includes(first.id))).toBe(true);

    // Claude Code's own copy is gone, as when Gork moved to another account: a new session, told the chat so far.
    await shutdownEngines();
    db.setAgentSession(c, { engine: "claude-code", id: "lost-1" });
    const anew = await ask(c, "and now?");
    expect(anew.error).toBeUndefined();
    expect(anew.text).toBe(`turn 1 of ${db.agentSession(c)!.id}: and now?`);
    expect(db.agentSession(c)!.id).not.toBe("lost-1");
    expect(logged().filter((l) => l.prompt).at(-1).prompt).toContain("swordfish");

    bot({ model: "agy:fake-1" });
    const d = chat();
    await ask(d, "the password is swordfish");
    const before = db.agentSession(d)!;
    await shutdownEngines();
    const told = await ask(d, "what was it?");
    expect(db.agentSession(d)!.id).not.toBe(before.id); // the fake can't load it, so a new session…
    expect(told.text).toStartWith(`turn 1 of ${db.agentSession(d)!.id}`);
    const prompt = logged().filter((l) => l.prompt).at(-1).prompt as string;
    expect(prompt).toContain("swordfish"); // …that's told the chat so far
    expect(prompt).toEndWith("what was it?");
  }, 30_000);

  test("settings list the CLIs and their models", async () => {
    let s: any;
    for (let i = 0; i < 20; i++) {
      s = await (await fetch(`${base()}/api/settings`)).json();
      if (s.models.some((m: any) => m.id === "agy:fake-2")) break;
      await Bun.sleep(200);
    }
    expect(s.agents.map((a: any) => [a.id, a.installed])).toEqual([["opencode", true], ["claude-code", true], ["agy", true]]);
    expect(s.models.find((m: any) => m.id === "claude-code:opus")?.provider).toBe("claude-code");
    expect(s.models.find((m: any) => m.id === "claude-code:opus")?.name).toBe("Claude Opus 5.6");
    expect(s.models.find((m: any) => m.id === "agy:fake-2")?.name).toBe("Fake Two");
  });

  test("stopping a reply interrupts the CLI", async () => {
    bot({ model: "claude-code:sonnet" });
    const c = chat();
    const reply = ask(c, "slow");
    await Bun.sleep(1500);
    const at = Date.now();
    await fetch(`${base()}/api/conversations/${c}/stop`, { method: "POST" });
    const r = await reply;
    expect(r.error).toBeUndefined();
    expect(Date.now() - at).toBeLessThan(4000); // the CLI took the interrupt (killing it is the 8 s fallback)
    expect((await ask(c, "still there?")).text).toBe(`turn 2 of ${db.agentSession(c)!.id}: still there?`);
  }, 20_000);

  test("opencode waits for Gork's MCP tools before prompting, and raw tool-call markup fails the reply", async () => {
    expect(hasRawToolMarkup('<｜DSML｜invoke name="web_fetch">')).toBe(true);
    expect(hasRawToolMarkup('<|tool_calls_section_begin|>call')).toBe(true);
    expect(hasRawToolMarkup('<tool_call>{"name":"web_fetch"}</tool_call>')).toBe(true);
    expect(hasRawToolMarkup("Here is an example:\n```\n<｜DSML｜invoke name=\"web_fetch\">\n```")).toBe(false);
    expect(hasRawToolMarkup("Use `<｜DSML｜invoke name=\"web_fetch\">` in tests.")).toBe(false);
    expect(hasRawToolMarkup("Top headlines from BBC and The Hindu.")).toBe(false);

    bot({ model: "fake-1", native_tools: false, auto_mode: false });
    const c = chat();
    const r = await ask(c, "raw-tool");
    expect(r.error).toContain("raw tool-call text");
    // Raw tool-call markup is not saved as an assistant reply, and the poisoned session is dropped.
    expect(db.messages(c).filter((m) => m.role === "assistant")).toEqual([]);
    expect(db.agentSession(c)).toBeNull();
    // Every OpenCode prompt sent in this test waited until MCP reported connected.
    const prompts = logged().filter((l) => l.opencodePrompt);
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.every((l) => l.mcpReady === true)).toBe(true);
  }, 20_000);
});
