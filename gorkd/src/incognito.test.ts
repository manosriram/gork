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

  expect(db.eraseChat(kept.id)).toBeNull(); // ordinary chats aren't erased
  expect(db.eraseChat(inc.id)?.ids.sort()).toEqual([inc.id, helper.id].sort());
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
  const { eraseChat } = await import("./main");
  const path = join(process.env.GORK_DATA, "gork.db");
  const db = openDb(path, { starters: true });
  const up = saveUpload("notes.txt", new TextEncoder().encode("secret pineapple plans"), "text/plain") as { url: string; name: string; size: number };
  const at = fileAt(up.url)!;
  expect(existsSync(at.path + ".gork.txt")).toBe(true);
  await Bun.write(at.path + ".gork.jpg", "the small copy made of a picture for the model");
  const inc = db.createConversation("gork", "New chat", true);
  db.addMessage(inc.id, "user", "secret pineapple plans", { files: [up] });

  expect(eraseChat(db, inc.id)).toBe(true);
  expect(existsSync(at.path)).toBe(false);
  expect(existsSync(at.path + ".gork.txt")).toBe(false);
  expect(existsSync(at.path + ".gork.jpg")).toBe(false);
  // secure_delete and the WAL checkpoint leave no copy of the text in the database file.
  for (const f of [path, path + "-wal"]) if (existsSync(f)) expect(Buffer.from(await Bun.file(f).arrayBuffer()).includes("pineapple")).toBe(false);
});

test("an ordinary chat goes only when asked for, with its hand-offs; a file another chat also has stays", async () => {
  process.env.GORK_DATA = mkdtempSync(join(tmpdir(), "gork-erase-"));
  const { saveUpload, fileAt } = await import("./phone");
  const { createServer } = await import("./main");
  const db = openDb(":memory:", { starters: true });
  const save = (n: string) => saveUpload(n, new TextEncoder().encode(n), "text/plain") as { url: string; name: string; size: number };
  const own = save("own.txt"), shared = save("shared.txt");
  const chat = db.createConversation("gork"), helper = db.createConversation("mail"), other = db.createConversation("gork");
  db.addMessage(chat.id, "user", "hi", { files: [own, shared] });
  db.addMessage(chat.id, "assistant", "done", { delegations: [{ id: "d1", bot: "mail", task: "job", conversation_id: helper.id, result: "" }] } as any);
  db.addMessage(other.id, "user", "again", { files: [shared] });
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
  const url = `${srv.url}api/conversations/${chat.id}`;
  try {
    expect((await fetch(url, { method: "PATCH", body: JSON.stringify({ title: "  " }) })).status).toBe(400);
    expect((await fetch(url, { method: "PATCH", body: JSON.stringify({ title: " Trip " }) })).status).toBe(200);
    expect(db.conversation(chat.id)!.title).toBe("Trip");
    expect((await fetch(url, { method: "DELETE" })).status).toBe(404);
    expect(db.conversation(chat.id)).not.toBeNull();
    expect((await fetch(url + "?ordinary=1", { method: "DELETE" })).status).toBe(200);
    expect([chat.id, helper.id].map(db.conversation)).toEqual([null, null]);
    expect(db.conversation(other.id)).not.toBeNull();
    expect(fileAt(own.url)).toBeNull();
    expect(fileAt(shared.url)).not.toBeNull();
  } finally {
    srv.stop(true);
  }
});

test("a new chat gets a short title, unless it was renamed first", async () => {
  process.env.GORK_API_KEY = "test";
  const { createServer } = await import("./main");
  const db = openDb(":memory:", { starters: true });
  db.setSetting("vision", "off");
  let rename: number | null = null;
  const chat = async function* (_: unknown, messages: { content: unknown }[]) {
    if (!String(messages[0].content).startsWith("Name this chat")) return yield { text: "ok" };
    if (rename) db.setTitle(rename, "Mine");
    yield { text: '"Keyboards under 10k"\n' };
  } as any;
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, chat, titles: true });
  const say = async (id: number) => { await (await fetch(`${srv.url}api/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ content: "Compare the three best keyboards in India" }) })).text(); await Bun.sleep(50); return db.conversation(id)!.title; };
  try {
    expect(await say(db.createConversation("gork").id)).toBe("Keyboards under 10k");
    rename = db.createConversation("gork").id;
    expect(await say(rename)).toBe("Mine");
  } finally {
    srv.stop(true);
    delete process.env.GORK_API_KEY;
  }
});
