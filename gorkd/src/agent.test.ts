import { expect, test } from "bun:test";
import { capResult, loopCatcher, mustWait, runTurn, stepLabel } from "./agent";
import { openDb } from "./db";
import type { ChatFn, ChatMessage, ToolCall } from "./llm";

const cfgFor = async () => ({ baseUrl: "", apiKey: "", model: "" });
const call = (id: string, name: string, args: object = {}): ToolCall => ({ id, name, arguments: JSON.stringify(args) });

test("hand-offs in one round run at the same time, and their results go back in call order", async () => {
  const db = openDb(":memory:", { starters: true });
  let inFlight = 0, most = 0;
  let second: ChatMessage[] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (JSON.stringify(tools ?? []).includes('"delegate"')) {
      if (messages.at(-1)!.role === "tool") return void ((second = messages), yield { text: "both done" });
      return void (yield { toolCalls: [
        call("m", "delegate", { bot: "mail", needs: [], part: "mail part" }),
        call("h", "delegate", { bot: "homelab", needs: [], part: "disk part" }),
      ] });
    }
    inFlight++, (most = Math.max(most, inFlight));
    await Bun.sleep(messages.at(-1)!.content === "mail part" ? 60 : 10); // mail finishes last
    inFlight--;
    yield { text: `answer to ${messages.at(-1)!.content}` };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "check mail and disk");
  const events: any[] = [];
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: (e) => events.push(e) });
  expect(most).toBe(2);
  const results = second.filter((m) => m.role === "tool") as { tool_call_id: string; content: string }[];
  expect(results.map((r) => [r.tool_call_id, r.content])).toEqual([["m", "answer to mail part"], ["h", "answer to disk part"]]);
  expect(message!.delegations!.map((d) => d.id)).toEqual(["m", "h"]);
  // Each card keeps its own id while streaming.
  expect(new Set(events.filter((e) => e.delegate).map((e) => e.delegate.id))).toEqual(new Set(["m", "h"]));
});

test("reads run together; writes wait their turn, and a read never overtakes a write in its area", () => {
  expect(mustWait(call("2", "calculate"), call("1", "weather"))).toBe(false);
  expect(mustWait(call("2", "email_read"), call("1", "calendar_create"))).toBe(false); // different areas
  expect(mustWait(call("2", "email_read"), call("1", "email_send"))).toBe(true);
  expect(mustWait(call("2", "email_send"), call("1", "email_read"))).toBe(true);
  expect(mustWait(call("2", "shell"), call("1", "calendar_create"))).toBe(true); // writes go one at a time
  expect(mustWait(call("2", "delegate", { bot: "mail" }), call("1", "delegate", { bot: "homelab" }))).toBe(false);
  expect(mustWait(call("2", "delegate", { bot: "mail" }), call("1", "delegate", { bot: "mail" }))).toBe(true); // one chat per bot
  expect(mustWait(call("2", "phone_messages"), call("1", "phone_send_sms"))).toBe(true);
  expect(mustWait(call("2", "list_tasks"), call("1", "schedule_task"))).toBe(true);
});

test("every result is capped per tool", () => {
  expect(capResult("calculate", "4")).toBe("4");
  const big = "x".repeat(50_000);
  expect(capResult("calculate", big).length).toBeLessThan(12_100);
  expect(capResult("browser_read", big).length).toBeLessThan(24_100);
  expect(capResult("web_fetch", big)).toContain("cut off: 34000 more characters");
});

test("the loop catcher calls out three identical calls, and three errors in a row from one tool", () => {
  const l = loopCatcher();
  expect(l.note([call("1", "web_fetch", { url: "a" })], ["ok"])).toBeUndefined();
  expect(l.note([call("2", "web_fetch", { url: "a" })], ["ok"])).toBeUndefined();
  expect(l.note([call("3", "web_fetch", { url: "a" })], ["ok"])).toContain("You're repeating web_fetch");
  const e = loopCatcher();
  expect(e.note([call("1", "shell", { command: "a" })], ["Error: x"])).toBeUndefined();
  expect(e.note([call("2", "shell", { command: "b" })], ["Error: y"])).toBeUndefined();
  expect(e.note([call("3", "shell", { command: "c" })], ["Error: z"])).toContain("You're repeating shell");
  const ok = loopCatcher(); // a success in between resets the streak
  for (const r of ["Error: x", "fine", "Error: y", "Error: z"]) expect(ok.note([call("x", "shell", { command: r })], [r])).toBeUndefined();
});

test("a bot stuck repeating a call gets a note before the step limit, and the turn still ends", async () => {
  const db = openDb(":memory:", { starters: true });
  let notes = 0, rounds = 0;
  const chat: ChatFn = async function* (_c, messages) {
    rounds++;
    if (messages.some((m) => m.role === "system" && String(m.content).startsWith("You're repeating"))) return void (notes++, yield { text: "I keep failing to list tasks; stopping." });
    yield { toolCalls: [call(`t${rounds}`, "list_tasks")] };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "list my tasks");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(rounds).toBe(4); // three calls, then the note, then the answer
  expect(notes).toBe(1);
  expect(message!.content).toContain("stopping");
});

test("update_plan streams a checklist and saves it with the reply", async () => {
  const db = openDb(":memory:", { starters: true });
  db.setSetting("mail_accounts", JSON.stringify([{ id: "me@x.com", email: "me@x.com", label: "Me", provider: "gmail", username: "me@x.com", imap: { host: "x", port: 993 }, smtp: { host: "x", port: 465 } }]));
  let tools: string[] = [];
  const chat: ChatFn = async function* (_c, messages, t) {
    tools = (t ?? []).map((x) => x.function.name);
    if (messages.at(-1)!.role === "tool") return void (yield { text: "Sorted." });
    yield { toolCalls: [call("p", "update_plan", { steps: [{ title: "Find newsletters", status: "done" }, { title: "Archive them", status: "doing" }, { title: "", status: "x" }] })] };
  };
  const convo = db.createConversation("mail");
  db.addMessage(convo.id, "user", "sort my inbox");
  const events: any[] = [];
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("mail")!, conversationId: convo.id, send: (e) => events.push(e) });
  expect(tools).toContain("update_plan");
  const plan = [{ title: "Find newsletters", status: "done" }, { title: "Archive them", status: "doing" }];
  expect(events.find((e) => e.plan)?.plan).toEqual(plan);
  expect(db.messages(convo.id).at(-1)!.plan).toEqual(plan);
  expect(message!.steps![0]).toMatchObject({ label: "Updated the plan", detail: "1 of 2 done" });
  expect(stepLabel(call("p", "update_plan", {}), db.bots()).label).toBe("Updating the plan");
});
