import { afterAll, beforeAll, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { openDb } from "./db";
import { chatBody, parseSse, responsesBody, type ChatFn } from "./llm";
import { createServer, firstJson } from "./main";
import { runBotsTool, runSettingsTool } from "./bots";
import { taskStore } from "./tasks";
import { clearModelCache } from "./providers";

// Nothing listens here: without it, chat tests fetch the real model list and the settings test sees those models.
const NO_MODELS = "http://127.0.0.1:1";
process.env.GORK_MODELS_URL = NO_MODELS;

const sse = (parts: string[]) =>
  new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(new TextEncoder().encode(p));
      c.close();
    },
  });
const collect = async <T>(gen: AsyncGenerator<T>) => {
  const out: T[] = [];
  for await (const x of gen) out.push(x);
  return out;
};

test("parseSse yields text across chunk boundaries and stops at [DONE]", async () => {
  const out = await collect(
    parseSse(
      sse([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choi',
        'ces":[{"delta":{"content":"lo"}}]}\n\n: keep-alive\n\n',
        'data: [DONE]\n\ndata: {"choices":[{"delta":{"content":"ignored"}}]}\n\n',
      ]),
    ),
  );
  expect(out).toEqual([{ text: "Hel" }, { text: "lo" }]);
});

test("Responses API: the request maps system, tool calls and results; the stream yields text then whole function calls", async () => {
  const body = responsesBody("m", [
    { role: "system", content: "be nice" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "Looking.", tool_calls: [{ id: "c1", type: "function", function: { name: "shell", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c1", content: "ok" },
  ], [{ type: "function", function: { name: "shell", description: "run", parameters: { type: "object" } } }]);
  expect(body).toMatchObject({
    instructions: "be nice",
    input: [{ role: "user", content: "hi" }, { role: "assistant", content: "Looking." }, { type: "function_call", call_id: "c1", name: "shell", arguments: "{}" }, { type: "function_call_output", call_id: "c1", output: "ok" }],
    tools: [{ type: "function", name: "shell", description: "run", parameters: { type: "object" } }],
  });
  const e = (o: object) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
  const out = await collect(parseSse(sse([
    e({ type: "response.output_text.delta", delta: "Hel" }), e({ type: "response.output_text.delta", delta: "lo" }),
    e({ type: "response.function_call_arguments.delta", delta: '{"a"' }),
    e({ type: "response.output_item.done", item: { type: "function_call", call_id: "c9", name: "shell", arguments: '{"a":1}' } }),
    e({ type: "response.completed" }),
  ])));
  expect(out).toEqual([{ text: "Hel" }, { text: "lo" }, { toolCalls: [{ id: "c9", name: "shell", arguments: '{"a":1}' }] }]);
});

test("pictures go as image parts in both the chat and the Responses request", () => {
  const msgs = [{ role: "user" as const, content: [{ type: "text" as const, text: "what's this?" }, { type: "image" as const, url: "data:image/jpeg;base64,AAAA" }] }];
  expect((chatBody("m", msgs).messages[0] as any).content).toEqual([{ type: "text", text: "what's this?" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } }]);
  expect((responsesBody("m", msgs).input[0] as any).content).toEqual([{ type: "input_text", text: "what's this?" }, { type: "input_image", image_url: "data:image/jpeg;base64,AAAA" }]);
  expect(chatBody("m", [{ role: "user", content: "plain" }]).messages[0]).toEqual({ role: "user", content: "plain" }); // text stays a string
});

test("parseSse assembles tool calls split over chunks", async () => {
  const d = (tc: object) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [tc] } }] })}\n\n`;
  const out = await collect(
    parseSse(
      sse([
        d({ index: 0, id: "call_a", function: { name: "delegate", arguments: '{"bot":' } }),
        d({ index: 0, function: { arguments: '"mail","task":"x"}' } }),
        d({ index: 1, id: "call_b", function: { name: "delegate", arguments: "{}" } }),
        "data: [DONE]\n\n",
      ]),
    ),
  );
  expect(out).toEqual([
    {
      toolCalls: [
        { id: "call_a", name: "delegate", arguments: '{"bot":"mail","task":"x"}' },
        { id: "call_b", name: "delegate", arguments: "{}" },
      ],
    },
  ]);
});

// Fake model: Gork delegates once, then summarizes; every other bot answers with its name.
let calls: { system: string; tools: string; session?: string }[] = [];
const fakeChat: ChatFn = async function* (cfg, messages, tools) {
  const system = (messages[0] as { content: string }).content;
  calls.push({ system, tools: (tools ?? []).map((t) => t.function.name).join(","), session: cfg.session });
  if (system.startsWith("You design")) {
    yield { text: 'Here you go:\n```json\n{"name": "Trip Buddy", "persona": "You are Trip Buddy. You plan weekend trips.", "skills": ["browser", "payments", "teleport", "browser"], "autonomy": "sometimes"}\n```' };
  } else if (system.startsWith("You are Gork")) {
    if (messages.at(-1)!.role === "tool") {
      yield { text: "Concierge says: " + (messages.at(-1) as { content: string }).content };
    } else {
      yield { text: "On it." };
      yield { toolCalls: [{ id: "c1", name: "delegate", arguments: JSON.stringify({ bot: "concierge", needs: ["browser"] }) }] };
    }
  } else {
    yield { text: `${system.split(".")[0]} done` };
  }
};

let server: ReturnType<typeof createServer>;
let base = "";
const db = openDb(":memory:", { starters: true });
beforeAll(() => {
  process.env.GORK_API_KEY = "test";
  db.setSetting("vision", "off"); // tool lists below don't depend on what the live model list says about pictures
  server = createServer(db, { hostname: "127.0.0.1", port: 0, chat: fakeChat });
  base = server.url.href.replace(/\/$/, "") + "/api";
});
afterAll(() => {
  server.stop(true);
  delete process.env.GORK_API_KEY;
});
const call = (path: string, method = "GET", body?: unknown) =>
  fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

test("direct chat with a skill bot streams, stores and titles", async () => {
  calls = [];
  const convo = await (await call("/bots/mail/conversations", "POST")).json();
  expect((await call(`/conversations/${convo.id}/messages`, "POST", {})).status).toBe(400);

  const text = await (await call(`/conversations/${convo.id}/messages`, "POST", { content: "hello" })).text();
  expect(text).toContain('"delta":"You are Mail done"');
  expect(calls).toEqual([{ system: expect.stringContaining("You are Mail"), tools: "web_fetch,remember,forget,update_memory,schedule_task,list_tasks,cancel_task,update_task,pause_task,resume_task,run_task_now,stop_task,task_history", session: expect.any(String) }]);
  expect(db.messages(convo.id).map((m) => [m.role, m.content])).toEqual([
    ["user", "hello"],
    ["assistant", "You are Mail done"],
  ]);
  expect(db.conversation(convo.id)!.title).toBe("hello");
});

test("a conversation made with a title keeps it after its first message", async () => {
  const convo = await (await call("/bots/mail/conversations", "POST", { title: "Quick chat" })).json();
  await (await call(`/conversations/${convo.id}/messages`, "POST", { content: "hello" })).text();
  expect(db.conversation(convo.id)!.title).toBe("Quick chat");
});

test("recent chats list every bot's chats, the one talked in last first, without incognito ones", async () => {
  const older = await (await call("/bots/mail/conversations", "POST", { title: "Older" })).json();
  const newer = await (await call("/bots/gork/conversations", "POST", { title: "Newer" })).json();
  await (await call("/bots/gork/conversations", "POST", { incognito: true })).json();
  await (await call(`/conversations/${older.id}/messages`, "POST", { content: "first" })).text();
  await (await call(`/conversations/${newer.id}/messages`, "POST", { content: "second" })).text();
  await (await call(`/conversations/${older.id}/messages`, "POST", { content: "back to this one" })).text();
  const list = await (await call("/conversations?limit=2")).json();
  expect(list.map((c: { id: number }) => c.id)).toEqual([older.id, newer.id]);
});

test("recent chats leave out the chat Gork handed work to, and list it as a helper of Gork's", async () => {
  const gork = db.createConversation("gork", "Plan a trip"), helper = db.createConversation("mail", "Find flights");
  db.addMessage(gork.id, "assistant", "Done", { delegations: [{ id: "x", bot: "mail", task: "Find flights", conversation_id: helper.id, result: "ok" }] });
  const list = await (await call("/conversations?limit=1000")).json();
  db.raw.run("DELETE FROM conversations WHERE id IN (?, ?)", [gork.id, helper.id]);
  expect(list.map((c: { id: number }) => c.id)).not.toContain(helper.id);
  expect(list.find((c: { id: number }) => c.id === gork.id).helpers).toEqual([{ id: helper.id, bot_id: "mail", title: "Find flights" }]);
});

test("recent chats search titles and messages, and filter by a bot or what it helped with", async () => {
  const trip = db.createConversation("gork", "Plan a trip"), helper = db.createConversation("mail", "Email the hotel"), food = db.createConversation("mail", "Dinner 100%");
  db.addMessage(trip.id, "user", "Somewhere warm in March");
  db.addMessage(trip.id, "assistant", "Done", { delegations: [{ id: "x", bot: "mail", task: "Email", conversation_id: helper.id, result: "ok" }] });
  const ids = async (query: string) => ((await (await call(`/conversations?limit=1000&${query}`)).json()) as { id: number }[]).map((c) => c.id);
  const [byTitle, byMessage, byPercent, byBot] = [await ids("q=trip"), await ids("q=MARCH"), await ids("q=100%25"), await ids("bot=mail")];
  db.raw.run("DELETE FROM conversations WHERE id IN (?, ?, ?)", [trip.id, helper.id, food.id]);
  expect(byTitle).toContain(trip.id);
  expect(byMessage).toEqual([trip.id]);
  expect(byPercent).toEqual([food.id]);
  expect(byBot).toContain(trip.id);
  expect(byBot).toContain(food.id);
  expect(byBot).not.toContain(helper.id);
});

test("recent chats go past 100, for scrolling back, and carry only what a list shows", async () => {
  const made = Array.from({ length: 120 }, (_, i) => db.createConversation("mail", `Chat ${i}`).id);
  const list = await (await call("/conversations?limit=1000")).json();
  for (const id of made) db.raw.run("DELETE FROM conversations WHERE id = ?", [id]);
  expect(list.filter((c: { id: number }) => made.includes(c.id)).length).toBe(120);
  expect(Object.keys(list[0]).sort()).toEqual(["bot_id", "created_at", "helpers", "id", "last_at", "title"]);
});

test("a recent chat is dated by its latest message, or by when it was made if it has none", async () => {
  const a = db.createConversation("mail", "Old, used today"), b = db.createConversation("mail", "Empty");
  db.raw.run("UPDATE conversations SET created_at = '2026-01-01 00:00:00' WHERE id IN (?, ?)", [a.id, b.id]);
  const m = db.raw.query("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, 'user', 'hi', '2026-02-02 00:00:00') RETURNING id").get(a.id) as { id: number };
  const list = await (await call("/conversations?limit=1000")).json();
  const at = (id: number) => list.find((c: { id: number }) => c.id === id).last_at;
  db.raw.run("DELETE FROM messages WHERE id = ?", [m.id]);
  db.raw.run("DELETE FROM conversations WHERE id IN (?, ?)", [a.id, b.id]);
  expect([at(a.id), at(b.id)]).toEqual(["2026-02-02 00:00:00", "2026-01-01 00:00:00"]);
});

test("a fresh message starts the model's context at it; the chat keeps the earlier ones", async () => {
  const convo = await (await call("/bots/mail/conversations", "POST", { title: "Quick chat" })).json();
  await (await call(`/conversations/${convo.id}/messages`, "POST", { content: "first ask" })).text();
  await (await call(`/conversations/${convo.id}/messages`, "POST", { content: "second ask", fresh: true })).text();
  const c = db.conversation(convo.id)!;
  expect(db.messages(convo.id, c.summary_upto)[0].content).toBe("second ask");
  expect(c.summary).toBe("");
  expect(db.messages(convo.id).length).toBe(4);
});

test("Gork delegates to Concierge, records the handoff and replays it as tool history", async () => {
  calls = [];
  const convo = await (await call("/bots/gork/conversations", "POST")).json();
  const text = await (await call(`/conversations/${convo.id}/messages`, "POST", { content: "tickets pls" })).text();
  expect(text).toContain('"status":"working"');
  expect(text).toContain('"delegateDelta"');
  // Gork routes: skills a bot is built around go to that bot. Android has Phone among other skills, so Gork keeps phone tools for what doesn't fit Android's role. Concierge (Browser and Payments, no Shell or Phone) gets browser, browser_pay, phone_otp and task tools.
  const browser = "browser_open,browser_read,browser_click,browser_type,browser_select,browser_press,browser_back,browser_find,browser_scroll,browser_wait,browser_tabs,browser_upload,browser_ask_user,browser_pay";
  const base = "web_fetch,remember,forget,update_memory"; // web_search joins them once a Brave key is set
  const all = `${base},image_convert,pdf_tool,media_tool,archive_tool,qr_code,spreadsheet,download,calculate,convert_units,world_time,weather,phone_spending,backups,manage_bots,app_settings,search_chats,delegate,phone_messages,phone_notifications,phone_contacts,phone_calendar,phone_send_sms,phone_files,phone_file_get,phone_places,phone_location_reminder,phone_otp,schedule_task,list_tasks,cancel_task,update_task,pause_task,resume_task,run_task_now,stop_task,task_history,update_plan,ask_user`; // Gork keeps the Tools skill while no bot has it, but not server_health: Homelab owns that
  // Two model calls, not three: Concierge's answer is Gork's reply, with no rewording round after it.
  expect(calls.map((c) => c.tools)).toEqual([all, `${base},${browser},phone_otp,schedule_task,list_tasks,cancel_task,update_task,pause_task,resume_task,run_task_now,stop_task,task_history,update_plan,ask_user`]);

  const [, reply] = db.messages(convo.id);
  expect(reply.content).toBe("On it.\n\nYou are Concierge done");
  expect(reply.delegations).toEqual([
    { id: "c1", bot: "concierge", task: "tickets pls", conversation_id: expect.any(Number), result: "You are Concierge done" },
  ]);
  // The sub-run lives in Concierge's own history.
  const sub = db.messages(reply.delegations![0].conversation_id);
  expect(sub.map((m) => m.content)).toEqual(["tickets pls", "You are Concierge done"]); // the user's own words, not Gork's rewrite
});

test("bot create / update / delete with validation", async () => {
  expect((await call("/bots", "POST", { name: "" })).status).toBe(400);
  expect((await call("/bots", "POST", { name: "X", persona: "p", character: "dragon" })).status).toBe(400);
  expect((await call("/bots", "POST", { name: "X", persona: "p", skills: ["hacking"] })).status).toBe(400);

  const made = await (await call("/bots", "POST", { name: "Trip Buddy", persona: "Plan trips.", character: "fish", skills: ["browser"] })).json();
  expect(made).toMatchObject({ id: "trip-buddy", character: "fish", skills: ["browser"], autonomy: "auto" });
  const twin = await (await call("/bots", "POST", { name: "Trip buddy!", persona: "Again." })).json();
  expect(twin.id).toBe("trip-buddy-2");

  const upd = await (await call("/bots/trip-buddy", "PUT", { mood: "wink", model: null })).json();
  expect(upd).toMatchObject({ mood: "wink", persona: "Plan trips.", model: null });
  expect((await call("/bots/trip-buddy", "PUT", { tone: "red" })).status).toBe(400);
  expect((await call("/bots/trip-buddy", "PUT", { tone: "#98c6f5" })).status).toBe(400); // light blue is Gork's
  expect((await call("/bots/gork", "PUT", { tone: "#98c6f5", character: "block_gork", mood: "wink" })).status).toBe(200); // the editor sends Gork's own avatar back

  // Off: its chats refuse messages, and Gork can't be turned off.
  expect((await call("/bots/trip-buddy", "PUT", { enabled: "no" })).status).toBe(400);
  expect(await (await call("/bots/trip-buddy", "PUT", { enabled: false, use_for: " Trips ", color: "plum", icon: "globe" })).json()).toMatchObject({ enabled: false, use_for: "Trips", color: "plum", icon: "globe" });
  expect((await call("/bots/trip-buddy", "PUT", { color: "yellow" })).status).toBe(400); // yellow means "needs you"
  const chat = await (await call("/bots/trip-buddy/conversations", "POST")).json();
  expect((await call(`/conversations/${chat.id}/messages`, "POST", { content: "hi" })).status).toBe(409);
  expect(await (await call("/bots/gork", "PUT", { enabled: false })).json()).toMatchObject({ enabled: true });
  expect((await call("/memory", "POST", { text: "" })).status).toBe(400);

  expect((await call("/bots/gork", "DELETE")).status).toBe(400);
  expect((await call("/bots/trip-buddy", "DELETE")).status).toBe(200);
  expect((await call("/bots/trip-buddy")).status).toBe(404);
});

// ---- Finishing the job: retries, no step limits, survives disconnects ----
import { MAX_ROUNDS, runTurn } from "./agent";
import { ModelError, RETRY_DELAYS, streamChat } from "./llm";

test("streamChat retries 503s, then streams; doesn't retry a bad key", async () => {
  RETRY_DELAYS.splice(0, RETRY_DELAYS.length, 5, 5, 5, 5, 5);
  let hits = 0;
  const srv = Bun.serve({
    port: 0,
    fetch: (req) => {
      hits++;
      if (req.headers.get("authorization") === "Bearer bad") return new Response("nope", { status: 401 });
      if (hits < 3) return new Response("busy", { status: 503 });
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    },
  });
  const cfg = { baseUrl: srv.url.href, apiKey: "good", model: "m" };
  try {
    expect(await collect(streamChat(cfg, []))).toEqual([{ text: "ok" }]);
    expect(hits).toBe(3);
    hits = 0;
    const err = await collect(streamChat({ ...cfg, apiKey: "bad" }, [])).catch((e) => e);
    expect(err).toBeInstanceOf(ModelError);
    expect(err.message).toContain("rejected the API key");
    expect(hits).toBe(1);
  } finally {
    srv.stop(true);
  }
});

const turn = async (chat: ChatFn, botId = "gork") => {
  const tdb = openDb(":memory:", { starters: true });
  const convo = tdb.createConversation(botId);
  tdb.addMessage(convo.id, "user", "do the thing");
  const events: any[] = [];
  const r = await runTurn({
    db: tdb,
    chat,
    cfgFor: async () => ({ baseUrl: "", apiKey: "", model: "" }),
    bot: tdb.bot(botId)!,
    conversationId: convo.id,
    send: (e) => events.push(e),
  });
  return { ...r, events };
};

test("a bot that never stops calling tools is asked to wrap up — no step-limit error", async () => {
  let rounds = 0;
  const { message, error, events } = await turn(async function* (_c, msgs, tools) {
    const sys = (msgs[0] as { content: string }).content;
    if (!sys.startsWith("You are Gork")) return void (yield { text: "did it" });
    rounds++;
    if (tools) yield { toolCalls: [{ id: `c${rounds}`, name: "list_tasks", arguments: "{}" }] }; // not delegate: one hand-off ends the turn
    else yield { text: "All done: here's where things stand." };
  });
  expect(error).toBeUndefined();
  expect(events.some((e) => e.error)).toBe(false);
  expect(rounds).toBe(MAX_ROUNDS + 1);
  expect(message!.content).toBe("All done: here's where things stand.");
});

test("a stream that breaks midway is rewound and re-run", async () => {
  let calls = 0;
  const { message, error, events } = await turn(async function* () {
    calls++;
    yield { text: "Half an ans" };
    if (calls === 1) throw new Error("socket hang up");
    yield { text: "wer, completed." };
  }, "mail");
  expect(error).toBeUndefined();
  expect(events).toContainEqual({ rewind: "" });
  expect(message!.content).toBe("Half an answer, completed.");
});

test("an empty reply gets one nudge instead of an empty answer", async () => {
  let calls = 0;
  const { message } = await turn(async function* () {
    if (++calls === 2) yield { text: "Here you go." };
  }, "mail");
  expect(calls).toBe(2);
  expect(message!.content).toBe("Here you go.");
});

test("the bot keeps working and saves its reply after the app disconnects", async () => {
  const tdb = openDb(":memory:", { starters: true });
  const slow: ChatFn = async function* () {
    await Bun.sleep(150);
    yield { text: "Finished anyway." };
  };
  process.env.GORK_API_KEY = "test";
  const srv = createServer(tdb, { hostname: "127.0.0.1", port: 0, chat: slow });
  try {
    const convo = tdb.createConversation("mail");
    const ac = new AbortController();
    const res = await fetch(`${srv.url.href}api/conversations/${convo.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ content: "hi" }),
      signal: ac.signal,
    });
    expect(res.status).toBe(200);
    ac.abort(); // the app goes away mid-turn
    await Bun.sleep(400);
    expect(tdb.messages(convo.id).map((m) => m.content)).toEqual(["hi", "Finished anyway."]);
  } finally {
    srv.stop(true);
  }
});

// ---- Provider + model list ----

test("settings: models come from the provider list; only chat+tools+chat-completions models; invalid picks rejected", async () => {
  const list = {
    data: [
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", type: "chat", capabilities: { tools: { supported: true } }, api: { "chat-completions": {} } },
      { id: "glm-5.3", name: "GLM-5.3", type: "chat", capabilities: { tools: { supported: true } }, api: { "chat-completions": {} } },
      { id: "claude-x", name: "Claude X", type: "chat", capabilities: { tools: { supported: true } }, api: { messages: {} } },
      { id: "emb", name: "Emb", type: "embedding", capabilities: {}, api: { embeddings: {} } },
    ],
  };
  const models = Bun.serve({ port: 0, fetch: () => Response.json(list) });
  process.env.GORK_MODELS_URL = models.url.href;
  clearModelCache();
  try {
    const s = await (await call("/settings")).json();
    expect(s.provider).toBe("opencode-go");
    expect(s.providers).toEqual([{ id: "opencode-go", name: "OpenCode Go" }]);
    expect(s.models.map((m: { id: string }) => m.id)).toEqual(["deepseek-v4.1-flash", "glm-5.3"]);
    expect(s.model).toBe("deepseek-v4.1-flash");

    expect((await call("/settings", "PUT", { model: "claude-x" })).status).toBe(400);
    expect((await call("/settings", "PUT", { provider: "openai" })).status).toBe(400);
    expect((await call("/settings", "PUT", { model: "glm-5.3" })).status).toBe(200);
    expect((await call("/bots/mail", "PUT", { model: "emb" })).status).toBe(400);
    expect((await call("/bots/mail", "PUT", { model: "glm-5.3" })).status).toBe(200);

    // Gork can do the same from chat: a bot's model through manage_bots, the defaults through app_settings.
    const gork = db.bot("gork")!;
    const tool = (name: string, args: object) => ({ id: "t", name, arguments: JSON.stringify(args) });
    const bots = (args: object) => runBotsTool(db, gork, tool("manage_bots", args), 1, () => {});
    expect((await bots({ action: "update", bots: ["mail"], model: "emb" })).result).toContain("doesn't offer");
    expect((await bots({ action: "update", bots: ["mail"], model: "deepseek-v4.1-flash" })).result).toContain("model deepseek-v4.1-flash");
    expect((await bots({ action: "update", bots: ["mail"], model: "default" })).result).toContain("model default");
    expect((await bots({ action: "update", bots: ["mail"], auto_mode: true })).result).toContain("nothing to change"); // auto mode stays in the app
    expect(await runSettingsTool(db, tool("app_settings", { action: "set", model: "claude-x" }))).toContain("doesn't offer");
    expect(await runSettingsTool(db, tool("app_settings", { action: "set", model: "deepseek-v4.1-flash", vision: "off" }))).toContain("Default model: deepseek-v4.1-flash. Pictures: off.");
    expect(db.getSetting("vision")).toBe("off");
    db.setSetting("vision", "auto");

    // The list endpoint going down falls back to the last good list.
    models.stop(true);
    clearModelCache();
    expect((await (await call("/settings")).json()).models).toHaveLength(2);
  } finally {
    models.stop(true);
    process.env.GORK_MODELS_URL = NO_MODELS;
    clearModelCache();
  }
});

test("each conversation sends its own stable x-opencode-session and a Gork user agent", async () => {
  const seen: { session: string | null; ua: string | null }[] = [];
  const srv = Bun.serve({
    port: 0,
    fetch: (req) => {
      seen.push({ session: req.headers.get("x-opencode-session"), ua: req.headers.get("user-agent") });
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
    },
  });
  try {
    const tdb = openDb(":memory:", { starters: true });
    const run = async (convId: number) => {
      tdb.addMessage(convId, "user", "hi");
      await runTurn({ db: tdb, chat: streamChat, cfgFor: async () => ({ baseUrl: srv.url.href, apiKey: "k", model: "m" }), bot: tdb.bot("mail")!, conversationId: convId, send: () => {} });
    };
    const a = tdb.createConversation("mail").id, b = tdb.createConversation("mail").id;
    await run(a);
    await run(a);
    await run(b);
    expect(seen[0].session).toMatch(/^gork-[0-9a-f-]{36}-\d+$/);
    expect(seen[1].session).toBe(seen[0].session);
    expect(seen[2].session).not.toBe(seen[0].session);
    expect(seen[0].ua).toBe("Gork/0.1");
  } finally {
    srv.stop(true);
  }
});

test("bots move onto block characters once, and keep later changes", () => {
  const path = `${tmpdir()}/gork-aura-${Date.now()}.db`;
  const first = openDb(path, { starters: true });
  expect(first.bot("gork")!.character).toBe("block_screen");
  expect(first.bot("mail")!.character).toBe("block_cube");
  first.updateBot("mail", { character: "block_wink" });
  expect(openDb(path, { starters: true }).bot("mail")!.character).toBe("block_wink"); // reopening doesn't redo it
});

test("bots on retired shapes move onto cubes once; cubes stay", () => {
  const path = `${tmpdir()}/gork-cubes-${Date.now()}.db`;
  const first = openDb(path, { starters: true });
  first.raw.run("UPDATE bots SET character = 'block_moon' WHERE id = 'homelab'");
  first.raw.run("UPDATE bots SET character = 'block_wink' WHERE id = 'mail'");
  first.raw.run("UPDATE settings SET value = 'block' WHERE key = 'avatar_style'");
  const db = openDb(path, { starters: true });
  expect(db.bot("homelab")!.character).toBe("block_beacon");
  expect(db.bot("mail")!.character).toBe("block_wink");
});

test("a bot wearing Gork's new character swaps to Gork's old one", () => {
  const path = `${tmpdir()}/gork-swap-${Date.now()}.db`;
  const first = openDb(path, { starters: true });
  first.raw.run("UPDATE bots SET character = 'block_obsidian' WHERE id = 'gork'");
  first.raw.run("UPDATE bots SET character = 'block_screen' WHERE id = 'homelab'");
  const db = openDb(path, { starters: true });
  expect(db.bot("gork")!.character).toBe("block_screen");
  expect(db.bot("homelab")!.character).toBe("block_obsidian");
});

test("files attached in chat are saved, linked on the message, and read by the model", async () => {
  const { mkdtempSync } = await import("node:fs");
  process.env.GORK_DATA = mkdtempSync("/tmp/gork-att-");
  const { saveUpload, fileForModel, fileAt } = await import("./phone");
  const pdf = saveUpload("../../etc/Sonnets.pdf", new Uint8Array([37, 80, 68, 70]), "application/pdf", "Shall I compare thee to a summer's day?");
  if (typeof pdf === "string") throw new Error(pdf);
  expect(pdf.name).toBe("Sonnets.pdf");
  expect(fileAt(pdf.url)?.size).toBe(4);
  expect(fileForModel(pdf)).toContain("summer's day");
  expect(fileForModel(pdf)).toContain(pdf.url);
  const txt = saveUpload("notes.md", new TextEncoder().encode("# Todo\nbuy milk"), "");
  expect(typeof txt !== "string" && fileForModel(txt)).toContain("buy milk");
  const pic = saveUpload("cat.jpg", new Uint8Array([1, 2]), "image/jpeg");
  expect(typeof pic !== "string" && fileForModel(pic)).toContain("can't see inside");
  expect(saveUpload("big.bin", new Uint8Array(21 * 1024 * 1024), "")).toBe("Files can be up to 20 MB");
  expect(fileAt("/api/files/..%2F..%2Fgork.db")).toBeNull();
});

test("messages come in pages, newest page first, for scrolling back", () => {
  const db = openDb(":memory:", { starters: true });
  const c = db.createConversation("gork");
  for (let i = 1; i <= 5; i++) db.addMessage(c.id, "user", `m${i}`);
  const last = db.messagePage(c.id, 2);
  expect(last.map((m) => m.content)).toEqual(["m4", "m5"]);
  expect(db.messagePage(c.id, 2, last[0].id).map((m) => m.content)).toEqual(["m2", "m3"]);
  expect(db.messagePage(c.id, 2, db.messagePage(c.id, 2, last[0].id)[0].id).map((m) => m.content)).toEqual(["m1"]);
});

test("Gork's glass-core avatar is Gork's alone", async () => {
  const { createServer } = await import("./main");
  const db = openDb(":memory:", { starters: true });
  const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
  const put = (id: string, body: object) => fetch(`${server.url}api/bots/${id}`, { method: "PUT", body: JSON.stringify(body) });
  try {
    const made = await fetch(`${server.url}api/bots`, { method: "POST", body: JSON.stringify({ name: "Copycat", persona: "x", character: "block_screen" }) });
    expect(made.status).toBe(400);
    expect((await put("mail", { character: "block_screen" })).status).toBe(400);
    expect((await put("gork", { character: "block_wink", tone: "#A6B8FF", name: "Gork" })).status).toBe(200);
    expect(db.bot("gork")!.character).toBe("block_screen"); // Gork keeps its own
  } finally {
    server.stop(true);
  }
});

test("DeepSeek is asked not to think; other models get no extra fields", () => {
  const m = [{ role: "user" as const, content: "hi" }];
  expect(chatBody("deepseek-v4.1-flash", m)).toEqual({ model: "deepseek-v4.1-flash", messages: m, stream: true, thinking: { type: "disabled" } });
  expect(chatBody("glm-5.3", m)).toEqual({ model: "glm-5.3", messages: m, stream: true });
});

test("the editor's wand writes a description from the bot's name, and saves nothing", async () => {
  const before = db.bots().length;
  const r = await fetch(`${base}/bots/describe`, { method: "POST", body: JSON.stringify({ name: "Trip Buddy", skills: ["browser"] }) });
  expect(r.status).toBe(200);
  expect(((await r.json()) as { persona: string }).persona).toStartWith("You write the instructions");
  expect(calls.at(-1)!.tools).toBe("");
  expect(calls.at(-1)!.session).toEndWith("-describe"); // OpenCode Go refuses calls without a session id
  expect(db.bots().length).toBe(before);
  const empty = await fetch(`${base}/bots/describe`, { method: "POST", body: JSON.stringify({ name: " " }) });
  expect(empty.status).toBe(400);
});

test("the task page's wand writes a task's prompt from its title, a reminder's too, and saves nothing", async () => {
  const ask = (b: object) => fetch(`${base}/tasks/describe`, { method: "POST", body: JSON.stringify(b) });
  const r = await ask({ title: "Check the servers", prompt: "look at disk on box1", action: "run" });
  expect(r.status).toBe(200);
  expect(((await r.json()) as { prompt: string }).prompt).toStartWith("You write what a personal assistant bot is told");
  expect(calls.at(-1)!.session).toEndWith("-describe");
  const remind = await ask({ title: "Call mom", prompt: "", action: "remind" });
  expect(((await remind.json()) as { prompt: string }).prompt).toStartWith("You write the text of a reminder");
  expect((await ask({ title: " ", prompt: "" })).status).toBe(400);
});

test("a bot is drafted from one line: only known skills, a safe independence, nothing saved", async () => {
  const before = db.bots().length;
  const r = await fetch(`${base}/bots/draft`, { method: "POST", body: JSON.stringify({ idea: "plans my weekend trips" }) });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ name: "Trip Buddy", persona: "You are Trip Buddy. You plan weekend trips.", use_for: "", icon: "bag", skills: ["browser", "payments"], autonomy: "balanced" });
  expect(calls.at(-1)!.tools).toBe("");
  expect(db.bots().length).toBe(before);
  expect((await fetch(`${base}/bots/draft`, { method: "POST", body: JSON.stringify({ idea: "  " }) })).status).toBe(400);
});

test("firstJson finds the object in a wrapped answer, and nothing in a broken one", () => {
  expect(firstJson('Sure! {"a": 1} hope that helps')).toEqual({ a: 1 });
  expect(firstJson("{not json}")).toBeNull();
  expect(firstJson("[1, 2]")).toBeNull();
});

test("gorkd never adds starter bots: a deleted one stays deleted, and a new database has only Gork", () => {
  const path = `${tmpdir()}/gork-nostart-${Date.now()}.db`;
  expect(openDb(path).bots().map((b) => b.id)).toEqual(["gork"]);
  const seeded = `${tmpdir()}/gork-seeded-${Date.now()}.db`;
  openDb(seeded, { starters: true }).raw.run("DELETE FROM bots WHERE id = 'concierge'");
  expect(openDb(seeded).bot("concierge")).toBeFalsy();
});

import { approvals as pendingAsks } from "./shell";
test("a question is answered with one of its choices, or own words when it allows them", async () => {
  const q = pendingAsks.ask({ bot_id: "concierge", bot_name: "Concierge", command: "Which show?", reason: "Needs your choice", kind: "question", options: ["6:30 PM", "9:45 PM"], allow_other: false, conversation_id: 1 });
  expect((await call(`/approvals/${q.approval.id}`, "POST", { answer: "midnight" })).status).toBe(400);
  expect((await call(`/approvals/${q.approval.id}`, "POST", { answer: " " })).status).toBe(400);
  expect((await call(`/approvals/${q.approval.id}`, "POST", { answer: "9:45 PM" })).status).toBe(200);
  expect(await q.reply).toBe("9:45 PM");
  expect((await call(`/approvals/${q.approval.id}`, "POST", { answer: "9:45 PM" })).status).toBe(404);
  const free = pendingAsks.ask({ bot_id: "concierge", bot_name: "Concierge", command: "Where to?", reason: "", kind: "question", options: [], allow_other: true, conversation_id: 1 });
  expect((await call(`/approvals/${free.approval.id}`, "POST", { answer: "Goa" })).status).toBe(200);
  expect(await free.reply).toBe("Goa");
});

test("making, editing or deleting a bot over HTTP tells open apps to refresh their sidebars", async () => {
  const { events } = await import("./tasks");
  const db = openDb(":memory:", { starters: true });
  const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
  const seen: string[] = [];
  const off = events.on((e) => seen.push(e.type));
  try {
    const made = (await (await fetch(`${server.url}api/bots`, { method: "POST", body: JSON.stringify({ name: "Finance", persona: "x" }) })).json()) as { id: string };
    await fetch(`${server.url}api/bots/${made.id}`, { method: "PUT", body: JSON.stringify({ name: "Money" }) });
    await fetch(`${server.url}api/bots/${made.id}`, { method: "DELETE" });
    expect(seen.filter((t) => t === "bots_changed").length).toBe(3);
  } finally {
    off();
    server.stop(true);
  }
});

test("a retried hand-off goes back to the same helper chat, without asking twice", async () => {
  const mdb = openDb(":memory:", { starters: true });
  mdb.setSetting("vision", "off");
  let helper = 0;
  const chat: ChatFn = async function* (_cfg, messages) {
    const system = (messages[0] as { content: string }).content;
    if (system.startsWith("You are Gork")) {
      const tries = messages.filter((m) => m.role === "tool").length;
      if (tries < 2) yield { toolCalls: [{ id: `d${tries}`, name: "delegate", arguments: JSON.stringify({ bot: "concierge" }) }] };
      else yield { text: "done" };
    } else if (helper++ === 0) throw new ModelError(500, "hiccup"); // not retried inside the helper's turn
    else yield { text: "Booked" };
  };
  const s = createServer(mdb, { hostname: "127.0.0.1", port: 0, chat });
  const api = s.url.href.replace(/\/$/, "") + "/api";
  const convo = await (await fetch(`${api}/bots/gork/conversations`, { method: "POST" })).json();
  await (await fetch(`${api}/conversations/${convo.id}/messages`, { method: "POST", body: JSON.stringify({ content: "book it" }) })).text();
  s.stop(true);
  const ds = mdb.messages(convo.id).at(-1)!.delegations!;
  expect(ds.map((d) => d.result)).toEqual(["Error: The model provider refused the request (500): hiccup", "Booked"]);
  expect(ds[0].conversation_id).toBe(ds[1].conversation_id);
  expect(mdb.messages(ds[1].conversation_id).map((m) => [m.role, m.content])).toEqual([["user", "book it"], ["assistant", "Booked"]]);
});

test("a short follow-up goes to the bot as written, and its question is the reply", async () => {
  const mdb = openDb(":memory:", { starters: true });
  mdb.setSetting("vision", "off");
  let gork = 0;
  const chat: ChatFn = async function* (_cfg, messages) {
    const system = (messages[0] as { content: string }).content;
    if (system.startsWith("You are Gork")) {
      gork++;
      const args = { bot: "concierge", part: "Find the receipt around 30 October and resend it; if several, ask me first", context: "They asked to resend the IndiGo receipt." };
      yield { toolCalls: [{ id: "d", name: "delegate", arguments: JSON.stringify(args) }] };
    } else yield { text: "Which one: the itinerary or the overview?" };
  };
  const s = createServer(mdb, { hostname: "127.0.0.1", port: 0, chat });
  const api = s.url.href.replace(/\/$/, "") + "/api";
  const convo = await (await fetch(`${api}/bots/gork/conversations`, { method: "POST" })).json();
  await (await fetch(`${api}/conversations/${convo.id}/messages`, { method: "POST", body: JSON.stringify({ content: "around 30th oct" }) })).text();
  s.stop(true);
  const last = mdb.messages(convo.id).at(-1)!;
  expect(gork).toBe(1); // no rewording call
  expect(last.content).toBe("Which one: the itinerary or the overview?");
  expect(mdb.messages(last.delegations![0].conversation_id)[0].content).toBe("around 30th oct\n\n(Context from the chat with Gork: They asked to resend the IndiGo receipt.)");
});

test("a short follow-up split across two bots keeps each bot's part", async () => {
  const mdb = openDb(":memory:", { starters: true });
  mdb.setSetting("vision", "off");
  const chat: ChatFn = async function* (_cfg, messages) {
    const system = (messages[0] as { content: string }).content;
    if (!system.startsWith("You are Gork")) return void (yield { text: "ok" });
    if (messages.some((m) => m.role === "tool")) return void (yield { text: "done" });
    const d = (id: string, bot: string, part: string) => ({ id, name: "delegate", arguments: JSON.stringify({ bot, part, context: "The homelab disk was full." }) });
    yield { toolCalls: [d("a", "concierge", "check its logs"), d("b", "mail", "mail me")] };
  };
  const s = createServer(mdb, { hostname: "127.0.0.1", port: 0, chat });
  const api = s.url.href.replace(/\/$/, "") + "/api";
  const convo = await (await fetch(`${api}/bots/gork/conversations`, { method: "POST" })).json();
  await (await fetch(`${api}/conversations/${convo.id}/messages`, { method: "POST", body: JSON.stringify({ content: "check its logs and mail me" }) })).text();
  s.stop(true);
  const ds = mdb.messages(convo.id).at(-1)!.delegations!;
  expect(ds.map((x) => [x.task, x.part])).toEqual([["check its logs", true], ["mail me", true]]);
});

