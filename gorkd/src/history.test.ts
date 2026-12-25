import { expect, test } from "bun:test";
import { openDb } from "./db";
import { KEEP, runTurn } from "./agent";
import type { ChatFn, ChatMessage } from "./llm";

const cfgFor = async () => ({ baseUrl: "http://x", apiKey: "k", model: "m" });

test("long chats send a running summary plus the last messages", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  for (let i = 1; i <= 27; i++) {
    db.addMessage(convo.id, "user", `question ${i}`);
    db.addMessage(convo.id, "assistant", `answer ${i}`);
  }
  db.addMessage(convo.id, "user", "latest question");
  const calls: ChatMessage[][] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    calls.push(messages);
    yield { text: tools ? "reply" : "SUMMARY: asked 1..15" };
  };
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  await Bun.sleep(10); // the summary is made after the reply, in the background

  // The reply goes first, with the whole chat; then the oldest messages are folded into a summary.
  expect(calls).toHaveLength(2);
  expect(calls[0].filter((m) => m.role === "user").length).toBe(28);
  expect(String(calls[1][1].content)).toContain("question 1\n");
  expect(String(calls[1][1].content)).not.toContain("latest question");

  // The next turn uses the stored summary and only the messages after it, without summarizing again.
  db.addMessage(convo.id, "user", "one more");
  calls.length = 0;
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  await Bun.sleep(10);
  expect(calls).toHaveLength(1);
  const turn = calls[0];
  expect(turn.some((m) => String(m.content).includes("SUMMARY: asked 1..15"))).toBe(true);
  const shown = turn.filter((m) => (m.role === "user" || m.role === "assistant") && !String(m.content).includes("SUMMARY"));
  expect(shown[0]).toEqual({ role: "user", content: "question 9" });
  expect(shown.at(-1)).toEqual({ role: "user", content: "one more" });
  expect(shown.length).toBeLessThanOrEqual(KEEP + 2);
});

test("a failed summary keeps the whole chat for that turn", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  for (let i = 1; i <= 26; i++) {
    db.addMessage(convo.id, "user", `q${i}`);
    db.addMessage(convo.id, "assistant", `a${i}`);
  }
  db.addMessage(convo.id, "user", "now");
  let turn: ChatMessage[] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (!tools) throw new Error("provider down");
    turn = messages;
    yield { text: "ok" };
  };
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(turn.filter((m) => m.role === "user").length).toBe(27);
  expect(db.conversation(convo.id)!.summary).toBeNull();
});

test("each turn's prompt starts with the previous turn's, byte for byte", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  const seen: ChatMessage[][] = [];
  const chat: ChatFn = async function* (_c, messages) {
    seen.push(messages);
    yield { text: "ok" };
  };
  for (const q of ["first", "second", "third"]) {
    db.addMessage(convo.id, "user", q);
    await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  }
  // The provider's cache only hits when a request starts with an earlier request, whole: each turn only appends.
  const json = (m: ChatMessage[]) => JSON.stringify(m).slice(0, -1);
  expect(json(seen[1]).startsWith(json(seen[0]))).toBe(true);
  expect(json(seen[2]).startsWith(json(seen[1]))).toBe(true);
  expect(String(seen[2][0].content)).not.toContain("Current time:");
});

test("model calls per turn: plain chat 1, a hand-off 2 (router + bot, no rewording after)", async () => {
  const db = openDb(":memory:", { starters: true });
  let n = 0;
  const chat: ChatFn = async function* (_c, messages, tools) {
    n++;
    const router = JSON.stringify(tools ?? []).includes('"delegate"');
    if (router && /mail/.test(String(messages.at(-1)!.content))) return void (yield { toolCalls: [{ id: "d1", name: "delegate", arguments: JSON.stringify({ bot: "mail", needs: ["email"] }) }] });
    yield { text: "done" };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "hi there");
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(n).toBe(1);
  n = 0;
  db.addMessage(convo.id, "user", "any unread mail?");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(n).toBe(2);
  expect(message!.delegations?.[0]?.bot).toBe("mail");
});

test("a follow-up hand-off to the same bot continues its chat, so it knows what it asked", async () => {
  const db = openDb(":memory:", { starters: true });
  const helperSaw: ChatMessage[][] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (JSON.stringify(tools ?? []).includes('"delegate"')) return void (yield { toolCalls: [{ id: `d${helperSaw.length}`, name: "delegate", arguments: JSON.stringify({ bot: "mail", needs: [] }) }] });
    helperSaw.push(messages);
    yield { text: helperSaw.length === 1 ? "Two numbers: 87784 75093 and 95972 20979. Which one?" : "Messaging 87784 75093." };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "message Bubu that I'm late");
  const first = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  db.addMessage(convo.id, "user", "877 one");
  const second = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(second.message!.delegations![0].conversation_id).toBe(first.message!.delegations![0].conversation_id);
  const said = JSON.stringify(helperSaw[1]);
  expect(said).toContain("message Bubu that I'm late");
  expect(said).toContain("Which one?");
});

test("a hand-off that refers back to Gork's own answer carries that context to the bot", async () => {
  const db = openDb(":memory:", { starters: true });
  const helperSaw: ChatMessage[][] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (JSON.stringify(tools ?? []).includes('"delegate"'))
      return void (yield { toolCalls: [{ id: "d1", name: "delegate", arguments: JSON.stringify({ bot: "homelab", needs: [], context: "'its' is the daily Hetzner backup that ran Dec 14 at 08:06." }) }] });
    helperSaw.push(messages);
    yield { text: "Here are its logs." };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "give its logs");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  const said = JSON.stringify(helperSaw[0]);
  expect(said).toContain("give its logs");
  expect(said).toContain("daily Hetzner backup that ran Dec 14");
  expect(message!.delegations![0].task).toBe("give its logs"); // the card still shows the user's own words
});

test("a brief that asks several bots for their parts: each gets only its part, and Gork writes the reply", async () => {
  const db = openDb(":memory:", { starters: true });
  const helperSaw: string[] = [];
  let gorkRound = 0;
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (JSON.stringify(tools ?? []).includes('"delegate"')) {
      gorkRound++;
      if (gorkRound === 1) return void (yield { toolCalls: [{ id: "m", name: "delegate", arguments: JSON.stringify({ bot: "mail", needs: [], part: "Summarise my unread mail." }) }] });
      if (gorkRound === 2) return void (yield { toolCalls: [{ id: "p", name: "delegate", arguments: JSON.stringify({ bot: "android", needs: [], part: "List today's calendar." }) }] });
      return void (yield { text: "News: …\nMail: 3 unread\nToday: free" });
    }
    helperSaw.push(String(messages.at(-1)?.content));
    yield { text: helperSaw.length === 1 ? "3 unread" : "free" };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "Morning brief: news, then my mail, then today's calendar.");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(helperSaw).toEqual(["Summarise my unread mail.", "List today's calendar."]);
  expect(gorkRound).toBe(3); // a part's answer isn't the reply: Gork puts the brief together
  expect(message!.content).toContain("News:");
});

test("a round's mail and calendar reads run together, and each result stays with its own call, in order", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("android");
  db.addMessage(convo.id, "user", "check my mail and calendar");
  let second: ChatMessage[] = [];
  const chat: ChatFn = async function* (_c, messages) {
    if (messages.at(-1)!.role === "tool") return void ((second = messages), yield { text: "done" });
    yield { toolCalls: [
      { id: "a", name: "email_read", arguments: JSON.stringify({ account: "one@x.com", uid: 1 }) },
      { id: "b", name: "calendar_events", arguments: "{}" },
      { id: "c", name: "email_read", arguments: JSON.stringify({ account: "two@x.com", uid: 2 }) },
    ] };
  };
  await runTurn({ db, chat, cfgFor, bot: db.bot("android")!, conversationId: convo.id, send: () => {} });
  const results = second.filter((m) => m.role === "tool") as { tool_call_id: string; content: string }[];
  expect(results.map((m) => m.tool_call_id)).toEqual(["a", "b", "c"]);
  expect(results[0].content).toContain("one@x.com");
  expect(results[2].content).toContain("two@x.com");
});

test("messages after an id come from the database, not a filter over the whole chat", () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("gork");
  const ids = [1, 2, 3].map((i) => db.addMessage(convo.id, "user", `m${i}`).id);
  expect(db.messages(convo.id).map((m) => m.content)).toEqual(["m1", "m2", "m3"]);
  expect(db.messages(convo.id, ids[0]).map((m) => m.content)).toEqual(["m2", "m3"]);
});

import { runSearchChats, searchChats } from "./history";
import { Database } from "bun:sqlite";

const q = (query: string, extra: object = {}) => runSearchChats(db2(), { id: "s", name: "search_chats", arguments: JSON.stringify({ query, ...extra }) });
let shared: ReturnType<typeof openDb> | undefined;
const db2 = () => shared!;

test("search_chats finds what was said and what tools found, with the bot, date and a link", () => {
  shared = openDb(":memory:", { starters: true });
  const db = shared;
  const mail = db.createConversation("mail", "Passport");
  db.addMessage(mail.id, "user", "Any news about my passport?");
  db.addMessage(mail.id, "assistant", "Yes, see below.", { calls: [{ id: "1", name: "email_read", arguments: "{}", result: "From: Passport Seva. Your application PS-2231 is dispatched by Speed Post." }] });
  const chat = db.createConversation("gork", "Dinner");
  db.addMessage(chat.id, "user", "Book dinner for Friday");

  const r = q("passport dispatched");
  expect(r).toContain("Mail · “Passport”");
  expect(r).toContain(`gork://chat/mail?conversation=${mail.id}`);
  expect(searchChats(db, "PS-2231")[0].snip).toContain("**PS**"); // tool output is searchable
  expect(searchChats(db, "dispatch")).toHaveLength(1); // stems match
  expect(q("passport", { bot: "gork" })).toContain("No past chat");
  expect(q("\"); DROP TABLE messages; --")).toContain("No past chat"); // punctuation can't break the query
  // A deleted chat leaves the index with it.
  db.raw.run("DELETE FROM conversations WHERE id = ?", [mail.id]);
  expect(searchChats(db, "passport")).toEqual([]);
});

test("the search index is filled from messages already there when it's first made", () => {
  const path = `${require("node:os").tmpdir()}/gork-fts-${Date.now()}.db`;
  const old = openDb(path, { starters: true });
  const c = old.createConversation("gork");
  old.addMessage(c.id, "user", "remember the plumber came on tuesday");
  old.raw.close();
  // Make it look like a database from before the index.
  const raw = new Database(path);
  raw.run("DROP TRIGGER messages_fts_add");
  raw.run("DROP TRIGGER messages_fts_drop");
  raw.run("DROP TABLE messages_fts");
  raw.close();
  const db = openDb(path);
  expect(searchChats(db, "plumber")).toHaveLength(1);
  db.raw.close();
  for (const f of [path, `${path}-wal`, `${path}-shm`]) require("node:fs").rmSync(f, { force: true });
});

test("a bot's chats: the one with the latest message is first, so opening a bot shows where it's working", () => {
  const db = openDb(":memory:", { starters: true });
  const older = db.createConversation("homelab", "older"), newer = db.createConversation("homelab", "newer");
  db.addMessage(older.id, "user", "one");
  db.addMessage(newer.id, "user", "two");
  expect(db.conversations("homelab").map((c) => c.title)).toEqual(["newer", "older"]);
  db.addMessage(older.id, "user", "Gork hands over a follow-up"); // continues the older chat
  expect(db.conversations("homelab").map((c) => c.title)).toEqual(["older", "newer"]);
});
