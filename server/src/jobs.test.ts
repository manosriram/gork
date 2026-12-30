import { afterAll, beforeAll, expect, test } from "bun:test";
import { openDb } from "./db";
import { asks, endProgress, firstLine, jobOf, noteProgress } from "./jobs";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { createServer } from "./main";
import { approvals, running } from "./shell";
import { events, runMark, taskStore } from "./tasks";

process.env.GORK_MODELS_URL = "http://127.0.0.1:1"; // no real model list

test("one line says what a reply or an ask is about", () => {
  expect(firstLine("\n---\n## **Two** [flights](http://x) left\nmore")).toBe("Two flights left");
  expect(firstLine("```\n- `df -h` ran")).toBe("df -h ran");
  expect(firstLine("a".repeat(200)).length).toBe(160);
  expect(asks({ command: "ls -la\npwd", reason: "look" })).toBe("Run ls -la");
  expect(asks({ kind: "question", command: "Which one?", reason: "Needs your choice" })).toBe("Which one?");
  expect(asks({ kind: "payment", command: "Pay ₹1,250 to Shop\nCard: Visa", reason: "This spends money" })).toBe("Pay ₹1,250 to Shop");
  expect(asks({ kind: "payment", command: "Order from Dosa Place: 2× Dosa", reason: "Place this Swiggy order" })).toBe("Place this Swiggy order");
});

test("a job waits, works, ends or fails, its helpers' asks and work included", async () => {
  const db = openDb(":memory:", { starters: true });
  const chat = db.createConversation("gork", "Tokyo"), helper = db.createConversation("concierge", "Fly", false, chat.id);
  const job = () => jobOf(db, { id: chat.id, helpers: [{ id: helper.id }] });
  expect(job()).toMatchObject({ state: "done", note: "", task: null });

  db.addMessage(chat.id, "user", "Find flights");
  expect(job()).toMatchObject({ state: "failed", note: "Ended without an answer" });

  running.set(chat.id, new AbortController());
  expect(job()).toMatchObject({ state: "working", note: "Thinking…", plan: null });
  noteProgress(chat.id, { step: { label: "Searching", status: "running" }, plan: [{ title: "Find", status: "doing" }] });
  expect(job()).toMatchObject({ state: "working", note: "Searching", plan: [{ title: "Find", status: "doing" }] });

  const { approval, answer } = approvals.request({ bot_id: "concierge", bot_name: "Concierge", command: "Pay ₹5 to X", reason: "", kind: "payment", conversation_id: helper.id });
  expect(job()).toMatchObject({ state: "waiting", note: "Pay ₹5 to X" });
  approvals.answer(approval.id, false);
  await answer;

  running.delete(chat.id); endProgress(chat.id);
  db.addMessage(chat.id, "assistant", "**Booked** seat 24A.\n\nDetails");
  expect(job()).toMatchObject({ state: "done", note: "Booked seat 24A.", plan: null });
  db.addMessage(chat.id, "assistant", "Half", { stopped: true });
  expect(job().note).toBe("Stopped");
});

test("a task run's chat goes by how the run went; a reminder's doesn't touch the chat it was set in", () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const make = (action: "run" | "remind", chat: number, outcome: string | null) => {
    const t = store.create({ bot_id: "gork", title: "Backups", prompt: "p", action, cron: "0 2 * * *", run_at: null, next_run_at: null });
    db.raw.run("INSERT INTO task_runs (task_id, started_at, finished_at, status, summary, conversation_id, outcome) VALUES (?, 1, 2, 'ok', 'Two plans failed', ?, ?)", [t.id, chat, outcome]);
    return t;
  };
  const a = db.createConversation("gork"), b = db.createConversation("gork");
  for (const c of [a, b]) { db.addMessage(c.id, "user", "x"); db.addMessage(c.id, "assistant", "All fine"); }
  const t = make("run", a.id, "failed");
  make("remind", b.id, null);
  expect(jobOf(db, { id: a.id, helpers: [] })).toMatchObject({ state: "failed", note: "Two plans failed", task: { id: t.id, title: "Backups" } });
  expect(jobOf(db, { id: b.id, helpers: [] })).toMatchObject({ state: "done", note: "All fine", task: null });
});

test("a task shows its last ten runs, oldest first", () => {
  const db = openDb(":memory:");
  const store = taskStore(db);
  const t = store.create({ bot_id: "gork", title: "Watch", prompt: "p", action: "run", cron: "0 * * * *", run_at: null, next_run_at: null });
  expect(store.view(t).recent).toEqual([]);
  const add = (status: string, quiet = 0, outcome: string | null = null) => db.raw.run("INSERT INTO task_runs (task_id, started_at, status, quiet, outcome) VALUES (?, 1, ?, ?, ?)", [t.id, status, quiet, outcome]);
  for (let i = 0; i < 6; i++) add("error");
  for (let i = 0; i < 5; i++) add("ok", 1);
  add("ok"); add("ok", 0, "partly"); add("running");
  const want = ["failed", "failed", "quiet", "quiet", "quiet", "quiet", "quiet", "done", "partly", "running"];
  expect(store.view(t).recent as string[]).toEqual(want);
  expect(store.views()[0].recent as string[]).toEqual(want);
  expect(runMark({ status: "ok", outcome: "failed", quiet: 0 })).toBe("failed");
});

// ---- Over HTTP ----

let release = () => {};
let revise = "";
const model: ChatFn = async function* (_cfg, messages) {
  if ((messages[0] as { content: string }).content.startsWith("You edit one skill")) return yield { text: revise };
  await new Promise<void>((r) => (release = r));
  yield { text: "Here you go" };
};
const db = openDb(":memory:", { starters: true });
let server: ReturnType<typeof createServer>, base = "";
beforeAll(() => {
  process.env.GORK_API_KEY = "test";
  server = createServer(db, { hostname: "127.0.0.1", port: 0, engine: scripted(model), scheduler: false });
  base = server.url.href + "api";
});
afterAll(() => { server.stop(true); delete process.env.GORK_API_KEY; });
const post = (path: string, body: object) => fetch(base + path, { method: "POST", body: JSON.stringify(body) });

test("the job list follows a reply, and tells the other apps when it starts and ends", async () => {
  let changed = 0;
  const off = events.on((e) => { if (e.type === "chats_changed") changed++; });
  const c = (await (await post("/bots/gork/conversations", {})).json()) as { id: number };
  const reply = await post(`/conversations/${c.id}/messages`, { content: "Find it" });
  const job = async () => ((await (await fetch(base + "/conversations")).json()) as any[]).find((x) => x.id === c.id);
  expect(changed).toBe(1);
  expect(await job()).toMatchObject({ title: "Find it", state: "working", helpers: [] });
  while (release.toString() === "() => {}") await Bun.sleep(5);
  release();
  await reply.text();
  expect(changed).toBe(2);
  expect(await job()).toMatchObject({ state: "done", note: "Here you go" });
  off();
});

test("changing a skill by talking gives back the edited skill and saves nothing", async () => {
  const before = db.bot("concierge")!;
  revise = JSON.stringify({ persona: "You are Concierge. No red-eyes.", use_for: "", skills: ["payments", "calendar", "teleport"], autonomy: "ask", said: "No red-eyes." });
  const r = await post("/bots/concierge/revise", { ask: "never pick red-eyes", persona: "You are Concierge.", use_for: "Trips" });
  // Payments needs the browser, and there's no teleport.
  expect(await r.json()).toEqual({ persona: "You are Concierge. No red-eyes.", use_for: "Trips", skills: ["calendar"], autonomy: "ask", said: "No red-eyes." });
  expect(db.bot("concierge")).toEqual(before);
  revise = "I'd rather not";
  expect((await post("/bots/concierge/revise", { ask: "x" })).status).toBe(502);
  expect((await post("/bots/concierge/revise", { ask: " " })).status).toBe(400);
  expect((await post("/bots/nobody/revise", { ask: "x" })).status).toBe(404);
});
