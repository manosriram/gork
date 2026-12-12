import { expect, test } from "bun:test";
import { openDb } from "./db";
import { KEEP, runTurn } from "./agent";
import type { ChatFn, ChatMessage } from "./llm";

const cfgFor = async () => ({ baseUrl: "http://x", apiKey: "k", model: "m" });

test("long chats send a running summary plus the last messages", async () => {
  const db = openDb(":memory:");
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

  // 1st call summarizes the oldest messages, 2nd is the real turn.
  expect(calls).toHaveLength(2);
  expect(String(calls[0][1].content)).toContain("question 1\n");
  expect(String(calls[0][1].content)).not.toContain("latest question");
  const turn = calls[1];
  expect(String(turn[0].content)).toContain("SUMMARY: asked 1..15");
  const shown = turn.filter((m) => m.role === "user" || m.role === "assistant");
  expect(shown).toHaveLength(KEEP - 1);
  expect(shown[0]).toEqual({ role: "user", content: "question 9" });
  expect(shown.at(-1)).toEqual({ role: "user", content: "latest question" });

  // Next turn reuses the stored summary without summarizing again.
  db.addMessage(convo.id, "user", "one more");
  calls.length = 0;
  await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(calls).toHaveLength(1);
  expect(String(calls[0][0].content)).toContain("SUMMARY: asked 1..15");
});

test("a failed summary keeps the whole chat for that turn", async () => {
  const db = openDb(":memory:");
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
