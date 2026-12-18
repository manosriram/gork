import { expect, test } from "bun:test";
import { openDb } from "./db";
import { searchChats } from "./history";

test("an incognito chat stays off the lists and out of search, and erasing it takes its hand-offs too", () => {
  const db = openDb(":memory:", { starters: true });
  const kept = db.createConversation("gork");
  db.addMessage(kept.id, "user", "pineapple pizza");
  const inc = db.createConversation("gork", "New chat", true);
  const helper = db.createConversation("android", "job", true);
  db.addMessage(inc.id, "user", "secret pineapple plans");
  db.addMessage(inc.id, "assistant", "done", { delegations: [{ id: "d1", bot: "android", task: "job", conversation_id: helper.id, result: "" }] } as any);

  expect(db.conversations("gork").map((c) => c.id)).toEqual([kept.id]);
  expect(searchChats(db, "pineapple").map((h) => h.conversation_id)).toEqual([kept.id]);
  expect(db.idleIncognito(60_000)).toEqual([]); // just talked
  expect(db.idleIncognito(-60_000).sort()).toEqual([inc.id, helper.id].sort());

  expect(db.eraseIncognito(kept.id)).toBe(false); // ordinary chats aren't erased
  expect(db.eraseIncognito(inc.id)).toBe(true);
  expect(db.conversation(inc.id)).toBeNull();
  expect(db.conversation(helper.id)).toBeNull();
  expect(db.conversation(kept.id)).not.toBeNull();
});

test("incognito chats answer with Grok, whatever model the bot is set to", async () => {
  const { runTurn } = await import("./agent");
  const db = openDb(":memory:", { starters: true });
  const models: string[] = [];
  const cfgFor = async (b: { model: string | null }) => ({ baseUrl: "http://x", apiKey: "k", model: b.model ?? "default" });
  const chat = async function* (cfg: { model: string }) { models.push(cfg.model); yield { text: "ok" }; } as any;
  for (const incognito of [false, true]) {
    const c = db.createConversation("gork", "New chat", incognito);
    db.addMessage(c.id, "user", "hi");
    await runTurn({ db, chat, cfgFor: cfgFor as any, bot: db.bot("gork")!, conversationId: c.id, send: () => {} });
  }
  expect(models).toEqual(["default", "grok-4.7"]);
});
