import { expect, test } from "bun:test";
import { runTurn, UNATTENDED } from "./agent";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { complete } from "./agents/turn";
import { openDb } from "./db";
import { createServer } from "./main";
import { approvals } from "./shell";
import { createScheduler, taskStore } from "./tasks";

// What a restart, a runaway run and a fresh start leave behind.

const say = (text: string): ChatFn => async function* () { yield { text }; };
const card = { bot_id: "homelab", bot_name: "Homelab", command: "sudo reboot", reason: "Restart the box" };

test("after a restart a yes/no that was waiting is shown as interrupted, in the chat the user sees", async () => {
  const db = openDb(":memory:", { starters: true });
  approvals.restore(db);
  const root = db.createConversation("gork", "Reboot"), helper = db.createConversation("homelab", "job", false, root.id);
  const { approval } = approvals.request({ ...card, conversation_id: helper.id });
  expect(db.savedApprovals()).toHaveLength(1);
  const saved = db.savedApprovals()[0] as object;
  approvals.answer(approval.id, false);
  db.saveApproval(approval.id, saved); // as if the server died before the answer

  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false }); // the server starts again
  try {
    const last = db.messages(root.id).at(-1)!;
    expect(last).toMatchObject({ role: "assistant", content: "", stopped: true });
    expect(last.shell![0]).toMatchObject({ command: "sudo reboot", status: "stopped", interrupted: true });
    expect(db.savedApprovals()).toEqual([]);
    const listed = (await (await fetch(`${srv.url}api/conversations`)).json()).find((c: any) => c.id === root.id);
    expect(listed).toMatchObject({ state: "failed", note: "Interrupted by a restart" });
  } finally {
    srv.stop(true);
  }
});

test("a question from before a restart can still be answered: the answer goes on as a message", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("concierge", "Tickets");
  db.addMessage(convo.id, "user", "book Dune");
  const question = (id: string, chat: number) => db.saveApproval(id, { id, created_at: 1, bot_id: "concierge", bot_name: "Concierge", command: "Which show?", reason: "", kind: "question", options: ["6:30", "9:45"], allow_other: false, conversation_id: chat });
  question("q1", convo.id);
  question("gone", 999);
  const other = db.createConversation("concierge", "Other");
  db.addMessage(other.id, "user", "book Oppenheimer");
  question("q2", other.id);
  let asked = "";
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine: scripted(async function* (_c, m) { asked = String(m.at(-1)!.content); yield { text: "Booked 9:45." }; }) });
  const post = (path: string, body: object) => fetch(`${srv.url}api/${path}`, { method: "POST", body: JSON.stringify(body) });
  try {
    expect(approvals.list().map((a) => a.id)).toEqual(["q1", "q2"]);
    expect((await post("approvals/q1", { answer: "9:45" })).status).toBe(200);
    for (let i = 0; i < 100 && db.messages(convo.id).length < 3; i++) await Bun.sleep(5);
    expect(asked).toContain("“Which show?”");
    expect(asked).toEndWith("My answer: 9:45");
    expect(db.messages(convo.id).at(-1)!.content).toBe("Booked 9:45.");
    // Writing something else instead drops the old question.
    await (await post(`conversations/${other.id}/messages`, { content: "never mind" })).text();
    expect(approvals.list()).toEqual([]);
    expect(db.savedApprovals()).toEqual([]);
  } finally {
    srv.stop(true);
  }
});

test("an incognito chat's approvals are never written down", () => {
  const db = openDb(":memory:", { starters: true });
  approvals.restore(db);
  const { approval } = approvals.request({ ...card, conversation_id: db.createConversation("gork", "x", true).id });
  expect(db.savedApprovals()).toEqual([]);
  approvals.answer(approval.id, false);
});

test("a run cut off by a restart isn't repeated by itself, unless it only watches", () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const make = (title: string, condition?: string) => {
    const t = store.create({ bot_id: "gork", title, action: "run", prompt: "do it", cron: "0 9 * * *", ...(condition ? { condition } : {}) } as any);
    db.raw.run("UPDATE tasks SET next_run_at = ? WHERE id = ?", [Date.now() + 9e8, t.id]);
    db.raw.run("INSERT INTO task_runs (task_id, started_at, status) VALUES (?, 1, 'running')", [t.id]);
    return t.id;
  };
  const once = make("Pay the bill"), watch = make("Price drop", "the price is under 100");
  const s = createScheduler(db, async () => ({ text: "" }));
  s.start(); // recovers first
  s.stop();
  expect(store.runs(once)).toHaveLength(1);
  expect(store.runs(once)[0]).toMatchObject({ status: "error", summary: expect.stringMatching(/^Interrupted.*Run it again/) });
  expect(store.runs(watch).length).toBeGreaterThan(1); // it's looking again already
  expect(store.runs(watch).at(-1)!.summary).toEndWith("Checking again.");
});

test("a run nobody watches ends when it uses too many tool calls, hand-offs included", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "Scheduled task: loop");
  let rounds = 0;
  const r = await runTurn({ db, engine: scripted(async function* () { rounds++; yield { toolCalls: [{ id: "x", name: "list_tasks", arguments: "{}" }] }; }), bot: db.bot("gork")!, conversationId: convo.id, send: () => {}, scheduled: true });
  expect(r.over).toBe(true);
  expect(r.error).toContain(`more than ${UNATTENDED.calls} times`);
  expect(rounds).toBeLessThanOrEqual(UNATTENDED.calls + 2);
});

test("writes one agent sends together run one after another", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "remind me twice");
  const log: string[] = [];
  const add = (id: string) => ({ id, name: "schedule_task", arguments: JSON.stringify({ title: id, action: "remind", details: id, cron: "0 9 * * *" }) });
  await runTurn({ db, engine: scripted(async function* (_c, m) { if (m.at(-1)!.role === "tool") return void (yield { text: "ok" }); yield { toolCalls: [add("a"), add("b"), add("c")] }; }), bot: db.bot("gork")!, conversationId: convo.id, send: (e: any) => e.step && log.push(e.step.status) });
  expect(log).toEqual(["running", "done", "running", "done", "running", "done"]);
  expect(taskStore(db).tasks().map((t) => t.title).sort()).toEqual(["a", "b", "c"]);
});

test("a fresh start drops the CLI's session; a deleted chat's goes too", async () => {
  const db = openDb(":memory:", { starters: true });
  const seen: string[] = [];
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine: scripted(async function* (_c, m) { seen.push(JSON.stringify(m)); yield { text: "ok" }; }) });
  try {
    const c = db.createConversation("mail");
    const send = async (body: object) => void (await (await fetch(`${srv.url}api/conversations/${c.id}/messages`, { method: "POST", body: JSON.stringify(body) })).text());
    await send({ content: "the password is swordfish" });
    expect(db.agentSession(c.id)).toMatchObject({ engine: "opencode" });
    await send({ content: "and?" });
    expect(seen[1]).toContain("swordfish");
    await send({ content: "new topic", fresh: true });
    expect(seen[2]).not.toContain("swordfish");
    expect(db.agentSession(c.id)).not.toBeNull(); // the new one's
  } finally {
    srv.stop(true);
  }
});

test("a chat is named after its first message, cut at a word", async () => {
  const db = openDb(":memory:", { starters: true });
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine: scripted(say("ok")) });
  try {
    const title = async (content: string) => {
      const c = db.createConversation("gork");
      await (await fetch(`${srv.url}api/conversations/${c.id}/messages`, { method: "POST", body: JSON.stringify({ content }) })).text();
      return db.conversation(c.id)!.title;
    };
    expect(await title("Weather today?")).toBe("Weather today?");
    expect(await title("Compare the three best mechanical keyboards you can buy in India right now")).toBe("Compare the three best mechanical keyboards you can buy in…");
  } finally {
    srv.stop(true);
  }
});

test("complete() asks once without tools, forgets the session, and passes errors on", async () => {
  let tools: unknown = "?";
  const engine = scripted(async function* (_c, m, t) { tools = t; yield { text: ` ${m[0].content}: ${m[1].content} ` }; });
  expect(await complete(engine, "m", "Say", "hi")).toBe("Say: hi");
  expect(tools).toBeUndefined();
  expect(complete(scripted(async function* () { throw new Error("no credit"); }), "m", "a", "b")).rejects.toThrow("no credit");
});

test("a skill that breaks off part-way isn't passed on as an answer", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork", "Check");
  const engine = scripted(async function* (_c, m) {
    if (String(m[0].content).startsWith("You are Homelab")) { yield { text: "First the disks." }; throw new Error("The CLI crashed."); }
    yield { text: "Homelab broke off." };
  });
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine });
  try {
    await (await fetch(`${srv.url}api/conversations/${convo.id}/messages`, { method: "POST", body: JSON.stringify({ content: "@Homelab check everything" }) })).text();
    const last = db.messages(convo.id).at(-1)!;
    expect(last.content).toBe("Homelab broke off.");
    expect(last.delegations![0].result).toBe("Error: The CLI crashed. It had got this far:\n\nFirst the disks.");
  } finally {
    srv.stop(true);
  }
});
