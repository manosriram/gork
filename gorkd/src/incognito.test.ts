import { expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  expect(db.eraseIncognito(kept.id)).toBeNull(); // ordinary chats aren't erased
  expect(db.eraseIncognito(inc.id)?.ids.sort()).toEqual([inc.id, helper.id].sort());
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

test("erasing an incognito chat deletes its files and zeroes the rows on disk", async () => {
  process.env.GORK_DATA = mkdtempSync(join(tmpdir(), "gork-incognito-"));
  const { saveUpload, fileAt } = await import("./phone");
  const { eraseIncognito } = await import("./main");
  const path = join(process.env.GORK_DATA, "gork.db");
  const db = openDb(path, { starters: true });
  const up = saveUpload("notes.txt", new TextEncoder().encode("secret pineapple plans"), "text/plain") as { url: string; name: string; size: number };
  const at = fileAt(up.url)!;
  expect(existsSync(at.path + ".gork.txt")).toBe(true);
  const inc = db.createConversation("gork", "New chat", true);
  db.addMessage(inc.id, "user", "secret pineapple plans", { files: [up] });

  expect(eraseIncognito(db, inc.id)).toBe(true);
  expect(existsSync(at.path)).toBe(false);
  expect(existsSync(at.path + ".gork.txt")).toBe(false);
  // secure_delete and the WAL checkpoint leave no copy of the text in the database file.
  for (const f of [path, path + "-wal"]) if (existsSync(f)) expect(Buffer.from(await Bun.file(f).arrayBuffer()).includes("pineapple")).toBe(false);
});
