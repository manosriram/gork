import { expect, test } from "bun:test";
import { COLORS, nextColor, openDb } from "./db";
import { scripted } from "./agents/fakes/scripted";
import { runBotsTool } from "./bots";
import { approvals } from "./shell";
import { tmpdir } from "node:os";
import { runTurn, taggedBots } from "./agent";
import { createScheduler, taskStore } from "./tasks";

const call = (args: object) => ({ id: "c1", type: "function" as const, function: { name: "manage_bots", arguments: "" }, name: "manage_bots", arguments: JSON.stringify(args) });

test("manage_bots: create, recolour, refuse Gork's avatar, delete only after approval", async () => {
  const db = openDb(":memory:", { starters: true });
  const gork = db.bot("gork")!;
  const run = (a: object) => runBotsTool(db, gork, call(a) as any, 1, () => {});

  const answer = async (yes: boolean) => {
    while (!approvals.list().length) await Bun.sleep(5);
    const a = approvals.list()[0];
    approvals.answer(a.id, yes);
    return a;
  };
  const chef = { action: "create", name: "Chef", persona: "You plan meals.", enabled: false, auto_mode: true };
  let made = run(chef);
  expect((await answer(false)).command).toContain("What to do: You plan meals.");
  expect((await made).result).toContain("didn't save");
  expect(db.bot("chef")).toBeNull();
  made = run(chef);
  await answer(true);
  expect((await made).result).toContain("chef: Chef");
  expect(db.bot("chef")).toMatchObject({ enabled: true, auto_mode: false, autonomy: "balanced", color: "magenta" }); // the first one no starter wears
  made = run({ action: "create", name: "Bills", persona: "You watch bills.", color: "magenta" }); // Chef's colour
  await answer(true);
  await made;
  expect(db.bot("bills")!.color).not.toBe("magenta");
  expect(db.bots().filter((b) => b.color === db.bot("bills")!.color)).toHaveLength(1);
  expect((await run({ action: "update", bots: ["mail"], tone: "#FF0000" })).result).toContain("avatar #FF0000");
  expect(db.bot("mail")!.tone).toBe("#FF0000");
  expect((await run({ action: "update", bots: ["mail"], character: "block_screen" })).result).toContain("Gork's own");
  expect((await run({ action: "update", bots: ["mail"], tone: "#98c6f5" })).result).toContain("Gork's own colour");
  expect((await run({ action: "delete", bots: ["gork"] })).result).toContain("no such bot");

  const all = db.bots().filter((b) => !b.is_master).map((b) => b.id);
  let p = run({ action: "delete", bots: all });
  while (!approvals.list().length) await Bun.sleep(5);
  approvals.answer(approvals.list()[0].id, false);
  expect((await p).result).toContain("did not approve");
  expect(db.bots().length).toBe(all.length + 1);

  p = run({ action: "delete", bots: all });
  while (!approvals.list().length) await Bun.sleep(5);
  approvals.answer(approvals.list()[0].id, true);
  await p;
  expect(db.bots().map((b) => b.id)).toEqual(["gork"]);
});

test("a skill gets the first free colour and keeps it; once all are worn, the least worn", () => {
  expect(nextColor([])).toBe("purple");
  expect(nextColor(["purple", "green"])).toBe("orange");
  expect(nextColor([...COLORS, "purple"])).toBe("orange");

  const path = `${tmpdir()}/gork-colors-${Date.now()}.db`;
  const old = openDb(path, { starters: true });
  old.createBot({ name: "Trips", persona: "x", tone: "#FFD166", shape: "circle", mood: "happy", character: "block_cube", skills: ["browser"], autonomy: "auto", auto_mode: false, model: null });
  old.raw.run("UPDATE bots SET color = ''"); // as before 0.14
  const seen = () => Object.fromEntries(openDb(path).bots().filter((b) => !b.is_master).map((b) => [b.id, b.color]));
  const first = seen();
  expect(first).toEqual({ mail: "purple", concierge: "plum", homelab: "orange", android: "green", trips: "magenta" });
  openDb(path).deleteBot("mail");
  const { mail: _, ...rest } = first;
  expect(seen()).toEqual(rest);
  expect(openDb(path).bot("trips")!.icon).toBe("globe");
});

test("a turned-off skill is never used: not offered to Gork, its chats refuse messages, its task runs fail with the reason", async () => {
  const db = openDb(":memory:", { starters: true });
  db.updateBot("mail", { enabled: false });
  const offered: string[] = [];
  const chat = async function* (_c: unknown, _m: unknown, tools?: any[]) {
    offered.push(...(tools ?? []).filter((t) => t.function.name === "delegate").flatMap((t) => t.function.parameters.properties.bot.enum));
    yield { text: "ok" };
  };
  const c = db.createConversation("gork");
  db.addMessage(c.id, "user", "@Mail anything new?");
  const { message } = await runTurn({ db, engine: scripted(chat as any), bot: db.bot("gork")!, conversationId: c.id, send: () => {} });
  expect(message!.content).toBe("ok");
  expect(offered).toContain("homelab");
  expect(offered).not.toContain("mail");

  let ran = 0;
  const sched = createScheduler(db, async () => (ran++, { text: "done" }));
  const t = taskStore(db).create({ bot_id: "mail", title: "Digest", prompt: "Sum up", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: null });
  const run = await sched.execute(t);
  expect(run).toMatchObject({ status: "error", conversation_id: null, quiet: 1 });
  expect(run!.summary).toContain("turned off");
  expect(ran).toBe(0);
});

test("@Trip planning means that skill, not one called Trip", () => {
  const named = (name: string) => ({ name }) as any;
  expect(taggedBots("@Trip planning find flights", [named("Trip"), named("Trip planning")]).map((b) => b.name)).toEqual(["Trip planning"]);
});
