import { expect, test } from "bun:test";
import { scripted } from "./agents/fakes/scripted";
import { openDb } from "./db";
import { createServer } from "./main";
import { forgetSuggestions, learnSuggestions, likely, pastPrompts, suggestions } from "./suggest";

const HOUR = 3_600_000;
const fresh = () => openDb(":memory:", { starters: true });
const say = (db: ReturnType<typeof fresh>, text: string, o: { incognito?: boolean; at?: number } = {}) => {
  const c = db.createConversation("gork", text.slice(0, 40), o.incognito), m = db.addMessage(c.id, "user", text);
  if (o.at) db.raw.run("UPDATE messages SET created_at = datetime(?, 'unixepoch') WHERE id = ?", [o.at / 1000, m.id]);
  return c.id;
};

test("only the user's own words from ordinary chats are learned from", () => {
  const db = fresh();
  const c = say(db, "How full is the disk?");
  say(db, "Something private to look up", { incognito: true });
  say(db, 'Scheduled task "Brief": tell me things');
  say(db, "My password is hunter2, log in for me");
  const helper = db.createConversation("mail", "Handed over", false, c);
  db.addMessage(helper.id, "user", "Look through the inbox");
  expect(pastPrompts(db).map((p) => p.text)).toEqual(["How full is the disk?"]);
});

test("what's asked often, lately and around this hour comes first", () => {
  const now = new Date(2026, 11, 29, 9), at = (days: number, hour: number) => new Date(2026, 11, 29 - days, hour).getTime();
  const p = (id: number, text: string, when: number, first = true) => ({ id, text, at: when, first });
  expect(likely([p(1, "What's on today?", at(1, 9)), p(2, "whats on today", at(2, 9)), p(3, "Order some dinner please", at(1, 20)), p(4, "Find flights to Goa", at(60, 9)), p(5, "yes", at(0, 8)), p(6, "and the other one too", at(0, 8), false)], now))
    .toEqual(["What's on today?", "Order some dinner please", "Find flights to Goa"]);
});

test("the model's guesses are checked, kept for the part of day, and made again only after something new", async () => {
  const db = fresh(), now = new Date(2026, 11, 29, 9).getTime(), asked: string[] = [];
  const write = async (_: string, prompt: string) => (asked.push(prompt), '```json\n{"morning":["@Mail what did I miss?","@Nobody do it","' + "x".repeat(90) + '","How full is the disk?","how full is the disk",7],"evening":["What\'s on tomorrow?"]}\n```');
  say(db, "Check the backups please", { at: now - 5 * HOUR });
  expect(await learnSuggestions(db, write, now)).toBe(false); // too little to go on
  say(db, "Check the backups please", { at: now - 4 * HOUR }), say(db, "Is the NAS awake?", { at: now - 3 * HOUR });
  expect(await learnSuggestions(db, write, now)).toBe(true);
  expect(asked[0]).toContain("Is the NAS awake?");
  expect(suggestions(db, new Date(now))).toEqual(["@Mail what did I miss?", "How full is the disk?", "Check the backups please", "Is the NAS awake?"]);
  expect(suggestions(db, new Date(2026, 11, 29, 20))[0]).toBe("What's on tomorrow?");
  expect(await learnSuggestions(db, write, now + 7 * HOUR)).toBe(false); // nothing new was asked
  say(db, "Water the plants tomorrow", { at: now + 6 * HOUR });
  expect(await learnSuggestions(db, write, now + 7 * HOUR)).toBe(true);
  db.updateBot("mail", { enabled: false });
  expect(suggestions(db, new Date(now))).not.toContain("@Mail what did I miss?");
});

test("a model that fails is left alone for a while, and a deleted chat's guesses go with it", async () => {
  const db = fresh(), now = Date.now();
  for (const t of ["One thing to do", "Two things to do", "Three things to do"]) say(db, t);
  let calls = 0;
  const broken = async () => { calls++; throw new Error("not signed in"); };
  await learnSuggestions(db, broken, now), await learnSuggestions(db, broken, now + 1000);
  expect(calls).toBe(1);
  expect(suggestions(db)).toHaveLength(3);
  // Deleted while the model is still thinking: its answer isn't kept.
  expect(await learnSuggestions(db, async () => (forgetSuggestions(db), '{"morning":["About that chat"]}'), now + 2 * HOUR)).toBe(false);
  expect(db.getSetting("suggestions")).toBeFalsy();
});

test("GET /api/suggestions answers at once, learns behind it, and deleting a chat clears what was learned", async () => {
  const db = fresh();
  const line = '["What did I miss today?"]';
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine: scripted(async function* () { yield { text: `{"morning":${line},"afternoon":${line},"evening":${line}}` }; }) });
  try {
    const get = async () => (await fetch(new URL("/api/suggestions", srv.url))).json();
    expect(await get()).toEqual([]);
    const ids = ["Check the backups please", "Is the NAS awake?", "Find a table for two"].map((t) => say(db, t));
    expect(await get()).toHaveLength(3);
    for (let i = 0; i < 100 && !db.getSetting("suggestions"); i++) await Bun.sleep(10);
    expect((await get())[0]).toBe("What did I miss today?");
    await fetch(new URL(`/api/conversations/${ids[1]}?ordinary=1`, srv.url), { method: "DELETE" });
    expect(await get()).toEqual(expect.arrayContaining(["Check the backups please"]));
    expect(await get()).not.toContain("Is the NAS awake?");
    expect(await get()).not.toContain("What did I miss today?");
  } finally {
    srv.stop(true);
  }
});
