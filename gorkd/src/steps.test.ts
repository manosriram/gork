import { expect, test } from "bun:test";
import { runTurn, stepLabel } from "./agent";
import { openDb } from "./db";
import type { ChatFn } from "./llm";
import { approvals } from "./shell";

const cfgFor = async () => ({ baseUrl: "", apiKey: "", model: "" });
const call = (name: string, args: object) => ({ id: "x", name, arguments: JSON.stringify(args) });

test("tool calls read as plain words, before and after", () => {
  const bots = openDb(":memory:", { starters: true }).bots();
  expect(stepLabel(call("email_search", { unread_only: true }), bots)).toEqual({ label: "Searching all inboxes for unread mail", detail: undefined });
  expect(stepLabel(call("email_search", { account: "me@x.com", query: "invoice" }), bots, "[me@x.com uid 1] a\n[me@x.com uid 2] b")).toEqual({ label: "Searched me@x.com for “invoice”", detail: "2 messages" });
  expect(stepLabel(call("email_read", { account: "me@x.com", uid: 3 }), bots, "From: Ann <a@x.com>\nTo: me\nSubject: Lunch?\n\nhi")).toEqual({ label: "Read “Lunch?”", detail: "Ann <a@x.com>" });
  expect(stepLabel(call("email_send", { to: ["a@x.com"] }), bots, "The user did not approve sending this email")).toEqual({ label: "Didn't send email to a@x.com", detail: "You said no" });
  expect(stepLabel(call("delegate", { bot: "homelab" }), bots).label).toBe("Using Homelab");
  expect(stepLabel(call("shell", { command: "df -h", reason: "Check disk space" }), bots, "Error: boom")).toEqual({ label: "Check disk space", detail: "boom" });
});

test("steps stream live and are saved with the reply", async () => {
  const db = openDb(":memory:", { starters: true });
  const chat: ChatFn = async function* (_c, messages) {
    if (messages.at(-1)!.role === "tool") return void (yield { text: "You have 2 tasks." });
    yield { toolCalls: [{ id: "t1", name: "list_tasks", arguments: "{}" }] };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "what's scheduled?");
  const events: any[] = [];
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: (e) => events.push(e) });
  expect(events.filter((e) => e.step).map((e) => e.step.status)).toEqual(["running", "done"]);
  expect(message!.steps).toEqual([{ id: "t1", label: "Checking your tasks", status: "done" }]);
  expect(db.messages(convo.id).at(-1)!.steps).toHaveLength(1);
});

test("stop ends the reply mid-stream, keeps what was said and marks it stopped", async () => {
  const db = openDb(":memory:", { starters: true });
  const stop = new AbortController();
  const chat: ChatFn = async function* (_c, _m, _t, signal) {
    yield { text: "Working on it" };
    stop.abort();
    if (signal?.aborted) throw new Error("aborted");
    yield { text: " never shown" };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "go");
  const events: any[] = [];
  const { message, error } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: (e) => events.push(e), signal: stop.signal });
  expect(error).toBeUndefined();
  expect(events.some((e) => e.error)).toBe(false);
  expect(message).toMatchObject({ content: "Working on it", stopped: true });
});

test("stop while waiting for an OK says no to it and ends the reply", async () => {
  const db = openDb(":memory:", { starters: true });
  const stop = new AbortController();
  const chat: ChatFn = async function* () {
    yield { toolCalls: [{ id: "s1", name: "shell", arguments: JSON.stringify({ command: "touch /tmp/gork-never", reason: "Make a file" }) }] };
  };
  const convo = db.createConversation("homelab");
  db.addMessage(convo.id, "user", "make a file");
  const turn = runTurn({ db, chat, cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: () => {}, signal: stop.signal });
  while (!approvals.list().length) await Bun.sleep(2);
  stop.abort();
  const { message } = await turn;
  expect(approvals.list()).toEqual([]);
  expect(message).toMatchObject({ stopped: true });
  expect(message!.shell![0].status).toBe("denied");
  expect(await Bun.file("/tmp/gork-never").exists()).toBe(false);
});

test("stop endpoint stops a running reply; 404 when nothing runs", async () => {
  const { createServer } = await import("./main");
  const db = openDb(":memory:", { starters: true });
  let started!: () => void;
  const begun = new Promise<void>((r) => (started = r));
  const chat: ChatFn = async function* (_c, _m, _t, signal) {
    yield { text: "Thinking" };
    started();
    await new Promise((_, rej) => signal!.addEventListener("abort", () => rej(new Error("aborted"))));
  };
  process.env.GORK_API_KEY = "test";
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, chat, scheduler: false });
  try {
    const u = (p: string) => new URL(p, srv.url);
    const convo = db.createConversation("gork");
    expect((await fetch(u(`/api/conversations/${convo.id}/stop`), { method: "POST" })).status).toBe(404);
    const res = fetch(u(`/api/conversations/${convo.id}/messages`), { method: "POST", body: JSON.stringify({ content: "hi" }) }).then((r) => r.text());
    await begun;
    const inProgress = async () => ((await (await fetch(u("/api/health"))).json()) as any).running; // the Mac app asks before quitting on it
    expect(await inProgress()).toBe(1);
    expect((await fetch(u(`/api/conversations/${convo.id}/stop`), { method: "POST" })).status).toBe(200);
    expect(await res).toContain('"stopped":true');
    expect(await inProgress()).toBe(0);
  } finally {
    delete process.env.GORK_API_KEY;
    srv.stop(true);
  }
});

test("Gork can't hand a browser job to a bot without the browser skill", async () => {
  const db = openDb(":memory:", { starters: true });
  db.updateBot("concierge", { skills: [] }); // like a Concierge whose skills were turned off
  const results: string[] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    const last = messages.at(-1)!;
    if (last.role === "tool") {
      results.push(String(last.content));
      return void (yield { text: "I'll do it myself." });
    }
    expect(JSON.stringify(tools)).toContain("concierge (Concierge), can use: no tools");
    yield { toolCalls: [{ id: "d1", name: "delegate", arguments: JSON.stringify({ bot: "concierge", task: "book tickets", needs: ["browser"] }) }] };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "book tickets");
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(results[0]).toContain("Concierge can't do this: it doesn't have the browser tool");
  expect(db.conversations("concierge")).toHaveLength(0); // nothing was handed over
});

test("a call card keeps where it happened in the reply, so text after it shows below it", async () => {
  const db = openDb(":memory:", { starters: true });
  const chat: ChatFn = async function* (_c, messages) {
    if (messages.at(-1)!.role === "tool") return void (yield { text: "All there." });
    yield { text: "  Let me look." };
    yield { toolCalls: [{ id: "s1", name: "shell", arguments: JSON.stringify({ command: "ls /", reason: "List the disk" }) }] };
  };
  const convo = db.createConversation("homelab");
  db.addMessage(convo.id, "user", "what's on the disk?");
  const events: any[] = [];
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: (e) => events.push(e) });
  expect(events.find((e) => e.shell)!.shell.at).toBe("  Let me look.".length); // live: offset in the streamed text
  expect(message!.content).toMatch(/^Let me look\.\s+All there\.$/);
  expect(message!.shell![0].at).toBe("Let me look.".length); // saved: offset in the trimmed text
});
