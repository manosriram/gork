import { expect, test } from "bun:test";
import { openDb } from "./db";
import { runBotsTool } from "./bots";
import { approvals } from "./shell";

const call = (args: object) => ({ id: "c1", type: "function" as const, function: { name: "manage_bots", arguments: "" }, name: "manage_bots", arguments: JSON.stringify(args) });

test("manage_bots: create, recolour, refuse Gork's avatar, delete only after approval", async () => {
  const db = openDb(":memory:", { starters: true });
  const gork = db.bot("gork")!;
  const run = (a: object) => runBotsTool(db, gork, call(a) as any, 1, () => {});

  expect((await run({ action: "create", name: "Chef", persona: "You plan meals." })).result).toContain("chef: Chef");
  expect((await run({ action: "update", bots: ["mail"], tone: "#FF0000" })).result).toContain("colour #FF0000");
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
