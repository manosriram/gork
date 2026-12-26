import { expect, test } from "bun:test";
import { capResult, loopCatcher, mostOf, mustWait, runTurn, stepLabel, taggedBots } from "./agent";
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

test("the loop catcher calls out a search in a third round even with other words, but not parallel reads or browsing", () => {
  const l = loopCatcher();
  // two searches in one round count once
  expect(l.note([call("1", "search_chats", { query: "github" }), call("2", "search_chats", { query: "gh" })], ["none", "none"])).toBeUndefined();
  expect(l.note([call("3", "search_chats", { query: "mail bot github" })], ["none"])).toBeUndefined();
  expect(l.note([call("4", "search_chats", { query: "github earlier" })], ["none"])).toContain("You're repeating search_chats. Answer now");
  const b = loopCatcher(); // clicking through a site isn't a search loop
  for (let i = 0; i < 6; i++) expect(b.note([call(String(i), "browser_click", { ref: String(i) })], ["ok"])).toBeUndefined();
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

test("with a model that takes pictures, attached photos go as images and browser bots can look", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { saveUpload } = await import("./phone");
  const prev = process.env.GORK_DATA;
  process.env.GORK_DATA = mkdtempSync(join(tmpdir(), "gork-vision-"));
  try {
    const db = openDb(":memory:", { starters: true });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64");
    const pic = saveUpload("receipt.png", png, "image/png") as { name: string; url: string; size: number };
    const convo = db.createConversation("concierge");
    db.addMessage(convo.id, "user", "what's on this receipt?", { files: [pic] });
    let sent: ChatMessage[] = [], tools: string[] = [];
    const chat: ChatFn = async function* (_c, messages, t) {
      (sent = messages), (tools = (t ?? []).map((x) => x.function.name));
      yield { text: "A coffee." };
    };
    const see = async () => ({ baseUrl: "", apiKey: "", model: "", vision: true });
    await runTurn({ db, chat, cfgFor: see, bot: db.bot("concierge")!, conversationId: convo.id, send: () => {} });
    const user = sent.findLast((m) => m.role === "user")!;
    expect(Array.isArray(user.content)).toBe(true);
    expect((user.content as any[])[0].text).toContain("[Attached picture: receipt.png");
    expect((user.content as any[])[1]).toMatchObject({ type: "image", url: expect.stringMatching(/^data:image\/(jpeg|png);base64,/) });
    expect(tools).toContain("browser_look");
    expect(String(sent[0].content)).toContain("browser_look shows you the tab");
    // The same chat with a text-only model: a line instead of the picture, and no looking.
    await runTurn({ db, chat, cfgFor, bot: db.bot("concierge")!, conversationId: convo.id, send: () => {} });
    expect(typeof sent.find((m) => m.role === "user")!.content).toBe("string");
    expect(tools).not.toContain("browser_look");
  } finally {
    rmSync(process.env.GORK_DATA!, { recursive: true, force: true });
    process.env.GORK_DATA = prev;
  }
});

test("a browser bot is told to check the result and quote the booking ID before saying it's done; it can ask the user to choose", async () => {
  const db = openDb(":memory:", { starters: true });
  let first: ChatMessage[] = [], tools: string[] = [];
  const chat: ChatFn = async function* (_c, messages, t) {
    first = messages;
    tools = (t ?? []).map((x) => x.function.name);
    yield { text: "ok" };
  };
  const convo = db.createConversation("concierge");
  db.addMessage(convo.id, "user", "book two tickets for Dune");
  await runTurn({ db, chat, cfgFor, bot: db.bot("concierge")!, conversationId: convo.id, send: () => {} });
  const system = String(first[0].content);
  expect(system).toContain("read the confirmation before telling the user it's done, and quote the booking ID or order number");
  expect(system).toContain("use it only when guessing would cost money or can't be undone");
  expect(tools).toContain("ask_user");
  expect(tools).not.toContain("notify"); // only on scheduled runs
});

test("a scheduled run can notify the user without ending the run", async () => {
  const db = openDb(":memory:", { starters: true });
  const { events: bus } = await import("./tasks");
  const seen: any[] = [];
  const off = bus.on((e) => e.type === "notify" && seen.push(e));
  let tools: string[] = [];
  const chat: ChatFn = async function* (_c, messages, t) {
    tools = (t ?? []).map((x) => x.function.name);
    if (messages.at(-1)!.role === "tool") return void (yield { text: "Checked." });
    yield { toolCalls: [call("n", "notify", { title: "Disk at 93%", message: "/ on homelab is nearly full", urgent: true })] };
  };
  const convo = db.createConversation("homelab");
  db.addMessage(convo.id, "user", "Scheduled task: check the disk");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: () => {}, scheduled: true });
  off();
  expect(tools.at(-1)).toBe("notify");
  expect(tools).not.toContain("ask_user"); // no one is there to answer a scheduled run
  expect(seen).toEqual([{ type: "notify", title: "Disk at 93%", body: "/ on homelab is nearly full", urgent: true, bot_id: "homelab", conversation_id: convo.id }]);
  expect(message!.content).toBe("Checked.");
  expect(message!.steps![0]).toMatchObject({ label: "Notified you (urgent)", detail: "Disk at 93%" });
});

test("a hand-off part that is most of the message counts as the whole message", () => {
  expect(mostOf("how's the disk space on the homelab", "how's the disk space on the homelab?")).toBe(true);
  expect(mostOf("check disk space on the homelab", "how's the disk space on the homelab?")).toBe(true);
  expect(mostOf("how's the disk on the homelab", "how's the disk on the homelab, and do I have any unread mail?")).toBe(false);
  expect(mostOf("anything", "")).toBe(false);
});

test("only the first @-tagged bot counts, found by name, not inside words or emails", () => {
  const db = openDb(":memory:", { starters: true });
  const bots = db.bots().filter((b) => !b.is_master);
  expect(taggedBots("@homelab and @Mail: lunch Thursday", bots).map((b) => b.id)).toEqual(["homelab"]);
  expect(taggedBots("write to me@mail.com, @Mailer", bots)).toEqual([]);
});

test("the bot the user tagged gets the message even when Gork answers itself", async () => {
  const db = openDb(":memory:", { starters: true });
  const events: any[] = [];
  const chat: ChatFn = async function* (_c, messages, tools) {
    if (!JSON.stringify(tools ?? []).includes('"delegate"')) return void (yield { text: `${messages.at(-1)!.content} → done` }); // the helper
    yield { text: "I'll do it myself." }; // ignores the tags
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "@Mail @Homelab check the backups mail");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: (e) => events.push(e) });
  expect(message!.delegations!.map((d) => d.bot)).toEqual(["mail"]); // @Homelab, tagged second, is just text
  expect(message!.content).toBe("@Mail @Homelab check the backups mail → done"); // the lone hand-off is the reply
  expect(events.some((e) => e.rewind === "")).toBe(true); // its own answer was taken back
});

test("an unambiguous leading @-tag delegates directly without a Gork router LLM call", async () => {
  const db = openDb(":memory:", { starters: true });
  let calls = 0;
  const chat: ChatFn = async function* (_c, messages, tools) {
    calls++;
    expect(JSON.stringify(tools ?? [])).not.toContain('"delegate"'); // Gork's router is never called
    yield { text: `homelab handled: ${messages.at(-1)!.content}` };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "@Homelab check disk space");
  const { message } = await runTurn({ db, chat, cfgFor, bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  expect(calls).toBe(1);
  expect(message!.delegations!.map((d) => d.bot)).toEqual(["homelab"]);
  expect(message!.content).toBe("homelab handled: @Homelab check disk space");
});

test("a message sent while a reply is still being worked on is told about that work, so it isn't started again", async () => {
  const db = openDb(":memory:", { starters: true });
  const convo = db.createConversation("homelab");
  const go = Promise.withResolvers<void>(), busy = Promise.withResolvers<void>();
  const seen: string[] = [];
  const chat: ChatFn = async function* (_c, messages) {
    const last = messages.findLast((m) => m.role === "user")!.content;
    if (last === "download it") {
      if (messages.at(-1)!.role === "tool") return void (busy.resolve(), await go.promise, yield { text: "downloaded" });
      return void (yield { toolCalls: [call("s", "calculate", { expression: "6*7" })] });
    }
    seen.push(JSON.stringify(messages));
    yield { text: "half way" };
  };
  const run = (signal?: AbortSignal) => runTurn({ db, chat, cfgFor, bot: db.bot("homelab")!, conversationId: convo.id, send: () => {}, signal });
  db.addMessage(convo.id, "user", "download it");
  const first = run();
  await busy.promise;
  db.addMessage(convo.id, "user", "what's the progress?");
  await run();
  expect(seen[0]).toContain("You are already working");
  expect(seen[0]).toContain("download it");
  expect(seen[0]).toContain("6*7");
  go.resolve();
  await first;
  db.addMessage(convo.id, "user", "and now?");
  await run();
  expect(seen[1]).not.toContain("You are already working"); // it ended: it's in the history now
});
