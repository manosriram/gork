import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { forgetHealth } from "./agents/health";
import { agentModels, modelsOf, noteStatus, setupEngines } from "./agents/registry";
import type { Engine, EngineModel, EngineStatus } from "./agents/types";
import { LOOKS, runChatsTool, runSettingsTool } from "./app";
import { runBotsTool } from "./bots";
import { openDb, type Db } from "./db";
import { checkModel } from "./providers";
import { approvals } from "./shell";
import { events, type GorkEvent } from "./tasks";

let db: Db, asked: number, probed: number, wait: number, list: EngineModel[], status: EngineStatus, agy: Engine, heard: GorkEvent[], off: () => void;
const store = () => ({ get: (id: string) => db.getSetting(`models:cli:${id}`), set: (id: string, json: string) => db.setSetting(`models:cli:${id}`, json), changed: () => events.emit({ type: "integrations_changed" }) });
/** As after a restart: nothing in memory, only what the database has. */
const restart = () => (setupEngines({ engines: [agy], models: store() }), forgetHealth());
beforeEach(() => {
  db = openDb(":memory:", { starters: true });
  asked = probed = wait = 0, list = [{ id: "neon", name: "Neon" }], status = { installed: true, signedIn: true, version: "1" }, heard = [];
  agy = { id: "agy", name: "Antigravity", probe: async () => (probed++, status), models: async () => (asked++, await Bun.sleep(wait), list), run: async () => ({}), forget() {}, erase: async () => {}, shutdown: async () => {} };
  off = events.on((e) => heard.push(e));
  restart();
});
afterEach(() => (off(), setupEngines({ engines: undefined }), forgetHealth()));

const call = (args: object) => ({ id: "t", name: "x", arguments: JSON.stringify(args) });
const ctx = () => ({ bot: db.bot("gork")!, conversationId: 999, card: () => {} });
const settings = async (args: object) => (await runSettingsTool(db, call(args), ctx())).result;
const bots = async (args: object) => (await runBotsTool(db, db.bot("gork")!, call(args), 999, () => {})).result;
/** Runs something that asks the user first, and answers. */
async function answer<T>(ok: boolean, job: Promise<T>): Promise<[string, T]> {
  for (let i = 0; i < 100 && !approvals.list().length; i++) await Bun.sleep(5);
  const a = approvals.list()[0];
  approvals.answer(a.id, ok);
  return [a.command, await job];
}
const ids = async () => (await agentModels()).map((m) => m.id);

test("a CLI is asked for its models once, and not again after a restart", async () => {
  expect(await ids()).toEqual(["agy:neon"]);
  expect(await ids()).toEqual(["agy:neon"]);
  expect(await checkModel(db, "agy:neon")).toBeNull();
  expect(asked).toBe(1);
  restart();
  probed = 0;
  expect(await ids()).toEqual(["agy:neon"]);
  expect([asked, probed]).toEqual([1, 0]);
});

test("a slow first list is announced when it's in", async () => {
  wait = 3200;
  expect(await ids()).toEqual([]);
  await Bun.sleep(500);
  expect(heard.filter((e) => e.type === "integrations_changed")).toHaveLength(1);
  expect(await ids()).toEqual(["agy:neon"]);
  expect(asked).toBe(1);
}, 10_000);

test("the list is read again for a new version, for a model it lacks, and when asked; a failure keeps it", async () => {
  await ids();
  list = [{ id: "neon", name: "Neon" }, { id: "argon", name: "Argon" }];
  noteStatus("agy", { ...status });
  expect(asked).toBe(1);
  noteStatus("agy", { ...status, version: "2" });
  await Bun.sleep(5);
  expect(await ids()).toEqual(["agy:neon", "agy:argon"]);
  list = [...list, { id: "xenon", name: "Xenon" }];
  expect(await checkModel(db, "agy:xenon")).toBeNull();
  expect(await checkModel(db, "agy:none")).toContain("doesn't offer");
  list = [{ id: "xenon", name: "Xenon" }, { id: "radon", name: "Radon" }];
  const said = await settings({ action: "refresh_models", cli: "agy" });
  expect(said).toContain("New: Radon. Gone: neon, argon.");
  list = [];
  expect(await settings({ action: "refresh_models", cli: "agy" })).toContain("from before stays");
  expect(await checkModel(db, "agy:none")).toContain("doesn't offer");
  expect((await modelsOf(agy)).map((m) => m.id)).toEqual(["xenon", "radon"]);
  status = { installed: true, signedIn: false, error: "Signed out." };
  noteStatus("agy", status);
  expect(await ids()).toEqual([]);
});

test("the theme can be changed from a chat, with the page's own themes", async () => {
  const src = readFileSync(join(import.meta.dir, "../../web/src/theme.ts"), "utf8");
  for (const kind of ["light", "dark"] as const) expect([...src.match(new RegExp(`^  ${kind}: (\\[.*\\]),$`, "m"))![1].matchAll(/\["(\w+)",/g)].map((m) => m[1])).toEqual(LOOKS[kind]);
  expect(await settings({ action: "appearance", mode: "dark", dark: "mocha" })).toContain("Changed");
  expect(heard).toContainEqual({ type: "appearance", mode: "dark", dark: "mocha" });
  expect(await settings({ action: "appearance", dark: "neon" })).toContain("Error");
});

test("giving a skill more freedom, or changing Gork, waits for the user", async () => {
  const [what, no] = await answer(false, bots({ action: "update", bots: ["mail"], auto_mode: true, native_tools: true }));
  expect(what).toContain("Run commands without asking");
  expect(no).toContain("did not approve");
  expect(db.bot("mail")!.auto_mode).toBeFalsy();
  await answer(true, bots({ action: "update", bots: ["mail"], auto_mode: true }));
  expect(db.bot("mail")!.auto_mode).toBeTruthy();
  expect(await bots({ action: "update", bots: ["mail"], auto_mode: false, enabled: false })).toContain("turned off"); // less freedom: no need to ask
  expect(db.bot("mail")!.auto_mode).toBeFalsy();
  const [self] = await answer(true, bots({ action: "update", bots: ["gork"], persona: "You are Gork, and brief.", enabled: false }));
  expect(self).toContain("You are Gork, and brief.");
  expect(db.bot("gork")).toMatchObject({ persona: "You are Gork, and brief." });
  expect(db.bot("gork")!.enabled).toBeTruthy();
  expect(await bots({ action: "delete", bots: ["gork"] })).toContain("no such bot");
});

test("accounts and cards are removed only with the user's yes, and one that isn't clear is asked back", async () => {
  expect(await settings({ action: "disconnect", what: "card" })).toContain("no card");
  const card = { label: "Visa", brand: "Visa", exp: "01/30" };
  for (const last4 of ["1111", "2222"]) db.addCard({ ...card, last4 } as any, "x" as any, "y" as any);
  expect(await settings({ action: "disconnect", what: "card" })).toContain("1111, 2222");
  await answer(false, settings({ action: "disconnect", what: "card", id: "1111" }));
  expect(db.cards()).toHaveLength(2);
  const [what] = await answer(true, settings({ action: "disconnect", what: "card", id: "1111" }));
  expect(what).toBe("Remove the Visa card ending 1111");
  expect(db.cards().map((c) => c.last4)).toEqual(["2222"]);
});

test("chats can be renamed and deleted from another one; incognito ones and the chat itself are left alone", async () => {
  const mine = db.createConversation("gork", "Mine"), old = db.createConversation("mail", "Old"), hidden = db.createConversation("gork", "Hidden", true);
  for (const c of [mine, old]) db.addMessage(c.id, "user", "hi");
  const chats = async (args: object) => (await runChatsTool(db, call(args), { ...ctx(), conversationId: mine.id })).result;
  expect(await chats({ action: "list" })).toContain(`${old.id}: Old`);
  expect(await chats({ action: "list" })).not.toContain("Hidden");
  await chats({ action: "rename", title: "New name" });
  expect(db.conversation(mine.id)!.title).toBe("New name");
  expect(await chats({ action: "delete", ids: [hidden.id] })).toContain("no chat");
  expect(await chats({ action: "delete", ids: [mine.id] })).toContain("can't delete itself");
  const [what] = await answer(true, chats({ action: "delete", ids: [old.id] }));
  expect(what).toBe("Delete Old");
  expect(db.conversation(old.id)).toBeNull();
});
