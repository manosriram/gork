import { expect, test } from "bun:test";
import { runAskUser } from "./ask";
import { openDb } from "./db";
import { approvals, type ShellCard } from "./shell";
import { events } from "./tasks";

const call = (args: object) => ({ id: "q1", name: "ask_user", arguments: JSON.stringify(args) });
const waitForPending = async () => {
  while (!approvals.list().length) await Bun.sleep(5);
  return approvals.list()[0];
};

test("ask_user shows the choices as a pending card and returns what the user picked", async () => {
  const db = openDb(":memory:", { starters: true });
  const cards: ShellCard[] = [];
  const seen: any[] = [];
  const off = events.on((e) => seen.push(e));
  const p = runAskUser(db.bot("concierge")!, call({ question: "Which show?", options: ["6:30 PM", "9:45 PM"] }), 7, (c) => cards.push(c));
  const a = await waitForPending();
  off();
  expect(a).toMatchObject({ kind: "question", command: "Which show?", options: ["6:30 PM", "9:45 PM"], allow_other: false, conversation_id: 7 });
  expect(seen.find((e) => e.type === "approval").approval.options).toEqual(["6:30 PM", "9:45 PM"]);
  expect(cards[0]).toMatchObject({ status: "pending", approval: a.id, kind: "question" });
  approvals.answer(a.id, true, "9:45 PM");
  const r = await p;
  expect(r.result).toBe("The user picked: 9:45 PM");
  expect(r.card).toMatchObject({ status: "done", output: "9:45 PM" });
});

test("ask_user: own words when allowed, skipping says so, and bad calls are errors", async () => {
  const db = openDb(":memory:", { starters: true });
  const bot = db.bot("concierge")!;
  const p = runAskUser(bot, call({ question: "Which seat?", options: ["Window", "Aisle"], allow_other: true }), 1, () => {});
  approvals.answer((await waitForPending()).id, true, "Any seat near the front");
  expect((await p).result).toBe("The user wrote: Any seat near the front");

  const skip = runAskUser(bot, call({ question: "Which flight?", options: ["IndiGo 6E-201", "Air India AI-505"] }), 1, () => {});
  approvals.answer((await waitForPending()).id, false);
  const s = await skip;
  expect(s.result).toContain("skipped");
  expect(s.card?.status).toBe("denied");

  // An app that can only say yes (from before questions) doesn't count as a choice.
  const yes = runAskUser(bot, call({ question: "Which?", options: ["A", "B"] }), 1, () => {});
  approvals.answer((await waitForPending()).id, true);
  expect((await yes).result).toContain("skipped");

  expect((await runAskUser(bot, call({ question: "Which?", options: ["Only one"] }), 1, () => {})).result).toContain("at least 2 options");
  expect((await runAskUser(bot, call({ options: ["A", "B"] }), 1, () => {})).result).toContain("question is required");
});
