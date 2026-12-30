import { expect, test } from "bun:test";
import { runTurn } from "./agent";
import { openDb } from "./db";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { createServer } from "./main";
import { running } from "./shell";
import { checkSchedule, createScheduler, describe as describeSchedule, events, liveSnapshot, nextCron, runResult, runTaskTool, taskStore, watchVerdict, type GorkEvent } from "./tasks";

const inAnHour = () => {
  const d = new Date(Date.now() + 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

test("schedules read as plain English", () => {
  const d = (cron: string) => describeSchedule({ cron, run_at: null });
  expect(d("0 8 * * *")).toBe("Every day · 8:00 AM");
  expect(d("30 9 * * 1-5")).toBe("Weekdays · 9:30 AM");
  expect(d("0 10 * * 0,6")).toBe("Weekends · 10:00 AM");
  expect(d("0 9 * * 1")).toBe("Mondays · 9:00 AM");
  expect(d("0 18 * * 1,3")).toBe("Mon, Wed · 6:00 PM");
  expect(d("0 9 1 * *")).toBe("Monthly · 1st · 9:00 AM");
  expect(d("0 9 22 * *")).toBe("Monthly · 22nd · 9:00 AM");
  expect(d("0 7 5 3 *")).toBe("Yearly · 5 Mar · 7:00 AM");
  expect(d("*/15 * * * *")).toBe("Every 15 minutes");
  expect(d("0 */2 * * *")).toBe("Every 2 hours");
  expect(d("5 4 1-7 * 1")).toBe("Custom (5 4 1-7 * 1)");
  const y = new Date().getFullYear();
  expect(describeSchedule({ cron: null, run_at: new Date(y, 11, 19, 9, 0).getTime() })).toMatch(/^Once · \w{3} 19 Dec · 9:00 AM$/);
  expect(describeSchedule({ cron: null, run_at: new Date(y + 1, 0, 2, 18, 30).getTime() })).toMatch(new RegExp(`^Once · \\w{3} 2 Jan ${y + 1} · 6:30 PM$`));
});

test("schedule validation", () => {
  expect(checkSchedule({})).toContain("exactly one");
  expect(checkSchedule({ cron: "0 9 * * *", at: inAnHour() })).toContain("exactly one");
  expect(checkSchedule({ cron: "nope" })).toContain("Invalid cron");
  expect(checkSchedule({ at: "tomorrow" })).toContain("isn't a time");
  expect(checkSchedule({ at: "2020-01-01T09:00" })).toContain("already passed");
  const ok = checkSchedule({ cron: " 0  9 * * * " }) as any;
  expect(ok.cron).toBe("0 9 * * *");
  expect(ok.next_run_at).toBeGreaterThan(Date.now());
  expect((checkSchedule({ at: inAnHour() }) as any).run_at).toBeGreaterThan(Date.now());
});

test("a bot schedules a reminder from chat: task saved, card on the reply, call replayed in history", async () => {
  const db = openDb(":memory:", { starters: true });
  const seen: any[][] = [];
  const chat: ChatFn = async function* (_c, messages) {
    seen.push(messages);
    if (messages.at(-1)!.role === "tool") return void (yield { text: "Done, I'll nudge you." });
    yield { toolCalls: [{ id: "t1", name: "schedule_task", arguments: JSON.stringify({ title: "Pay rent", action: "remind", details: "Pay the rent", cron: "0 9 1 * *" }) }] };
  };
  const convo = db.createConversation("gork");
  db.addMessage(convo.id, "user", "remind me to pay rent on the 1st every month");
  const events: any[] = [];
  const { message } = await runTurn({ db, engine: scripted(chat), bot: db.bot("gork")!, conversationId: convo.id, send: (e) => events.push(e) });

  const [t] = taskStore(db).tasks();
  expect(t).toMatchObject({ bot_id: "gork", title: "Pay rent", action: "remind", cron: "0 9 1 * *", enabled: 1 });
  expect(message!.tasks).toEqual([{ id: t.id, title: "Pay rent", action: "remind", when: "Monthly · 1st · 9:00 AM" }]);
  expect(events).toContainEqual({ task: message!.tasks![0] });
  expect(seen[0].some((m) => m.role === "system" && String(m.content).includes("Current time:"))).toBe(true);

  // Next turn: the model sees its earlier schedule_task call and result.
  db.addMessage(convo.id, "user", "thanks");
  await runTurn({ db, engine: scripted(async function* (_c, m) { seen.push(m as any); yield { text: "np" }; }), bot: db.bot("gork")!, conversationId: convo.id, send: () => {} });
  const replay = seen.at(-1)!;
  expect(JSON.stringify(replay)).toContain('schedule_task → Scheduled #1'); // a session that starts over is told
});

test("skill bots can only schedule for themselves; bad schedules come back as errors the model can fix", async () => {
  const db = openDb(":memory:", { starters: true });
  const results: string[] = [];
  const attempts = [
    { title: "x", action: "run", details: "y", cron: "0 9 * * *", bot: "concierge" },
    { title: "x", action: "remind", details: "y", cron: "every monday" },
  ];
  let i = 0;
  const chat: ChatFn = async function* (_c, messages) {
    const last = messages.at(-1)!;
    if (last.role === "tool") results.push((last as any).content);
    if (i < attempts.length) yield { toolCalls: [{ id: `c${i}`, name: "schedule_task", arguments: JSON.stringify(attempts[i++]) }] };
    else yield { text: "ok" };
  };
  const convo = db.createConversation("mail");
  db.addMessage(convo.id, "user", "x");
  await runTurn({ db, engine: scripted(chat), bot: db.bot("mail")!, conversationId: convo.id, send: () => {} });
  expect(results[0]).toContain("only schedule tasks for yourself");
  expect(results[1]).toContain("Invalid cron");
  expect(taskStore(db).tasks()).toHaveLength(0);
});

test("scheduler: reminders fire once, repeats move on, 'run' tasks run their bot, failures retry, crashes recover", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const ran: string[] = [];
  let fail = false;
  const sched = createScheduler(db, async (bot, convId) => {
    ran.push(`${bot.id}:${db.messages(convId)[0].content}`);
    return fail ? { text: "", error: "provider down" } : { text: "Inbox: 3 new, nothing urgent." };
  });
  const past = Date.now() - 1000;
  const once = store.create({ bot_id: "gork", title: "Call Mom", prompt: "Call Mom", action: "remind", cron: null, run_at: past, next_run_at: past });
  const daily = store.create({ bot_id: "mail", title: "Digest", prompt: "Sum up my inbox", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: past });
  const seen: GorkEvent[] = [];
  const off = events.on((e) => seen.push(e));
  await sched.tick();
  off();

  expect(store.task(once.id)!.next_run_at).toBeNull();
  expect(store.lastRun(once.id)).toMatchObject({ status: "ok", summary: "Call Mom", conversation_id: null });
  expect(store.task(daily.id)!.next_run_at).toBeGreaterThan(Date.now());
  expect(ran).toHaveLength(1);
  expect(ran[0]).toStartWith('mail:Scheduled task "Digest":\nSum up my inbox\n\nNo one is watching this run');
  expect(store.lastRun(daily.id)).toMatchObject({ status: "ok", summary: "Inbox: 3 new, nothing urgent." });
  expect(store.lastRun(daily.id)!.message_id).toBe(db.messages(store.lastRun(daily.id)!.conversation_id!)[0].id);
  expect(seen.filter((e) => e.type === "task_run").map((e: any) => e.run.status).sort()).toEqual(["ok", "ok", "running", "running"]);

  // Nothing more is due: a second tick runs nothing.
  await sched.tick();
  expect(ran).toHaveLength(1);

  // A failure is retried in a couple of minutes instead of waiting until tomorrow.
  fail = true;
  store.update(daily.id, { next_run_at: Date.now() - 1 });
  await sched.tick();
  expect(store.lastRun(daily.id)).toMatchObject({ status: "error", summary: "provider down" });
  const retryIn = store.task(daily.id)!.next_run_at! - Date.now();
  expect(retryIn).toBeGreaterThan(60_000);
  expect(retryIn).toBeLessThan(3 * 60_000);

  // A run left 'running' by a crash is marked failed and the task re-queued.
  db.raw.run("INSERT INTO task_runs (task_id, started_at, status) VALUES (?, ?, 'running')", [daily.id, Date.now()]);
  sched.start(60_000);
  sched.stop();
  const runs = store.runs(daily.id);
  expect(runs.some((r) => r.summary.startsWith("Interrupted"))).toBe(true);
});

test("a run the user stops is marked stopped by you and isn't retried", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const sched = createScheduler(db, async () => ({ text: "Half done", stopped: true }));
  const daily = store.create({ bot_id: "mail", title: "Digest", prompt: "Sum up my inbox", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: Date.now() - 1000 });
  await sched.tick();
  expect(store.lastRun(daily.id)).toMatchObject({ status: "error", summary: "Stopped by you." });
  expect(store.task(daily.id)!.next_run_at).toBe(nextCron("0 8 * * *")); // its regular time, not a retry in a few minutes
});

test("stop_task aborts the task's run that's going", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const t = store.create({ bot_id: "mail", title: "Digest", prompt: "Sum up my inbox", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: null });
  const stop = (from: number) => runTaskTool(db, db.bot("gork")!, { id: "s", name: "stop_task", arguments: JSON.stringify({ id: t.id }) }, from).result;
  expect(stop(9999)).toContain("isn't running");
  const c = db.createConversation("mail", "Digest");
  db.raw.run("INSERT INTO task_runs (task_id, started_at, status, conversation_id) VALUES (?, ?, 'running', ?)", [t.id, Date.now(), c.id]);
  const ctl = new AbortController();
  running.set(c.id, ctl);
  try {
    expect(stop(c.id)).toContain("that's this run"); // a run can't stop itself
    expect(ctl.signal.aborted).toBe(false);
    expect(stop(9999)).toBe(`Stopped #${t.id} "Digest".`);
    expect(ctl.signal.aborted).toBe(true);
  } finally {
    running.delete(c.id);
  }
});

test("tasks API: list, pause/resume, reschedule, run now, today, events stream", async () => {
  const db = openDb(":memory:", { starters: true });
  const chat: ChatFn = async function* () {
    yield { text: "All done." };
  };
  process.env.GORK_API_KEY = "test";
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, engine: scripted(chat), scheduler: false });
  const api = (path: string, method = "GET", body?: unknown) =>
    fetch(`${srv.url.href}api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const store = taskStore(db);
  try {
    const t = store.create({ bot_id: "mail", title: "Digest", prompt: "Sum up", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: Date.now() + 1e6 });
    const list = await (await api("/tasks")).json();
    expect(list[0]).toMatchObject({ id: t.id, when: "Every day · 8:00 AM", last: null, running: false });

    expect((await (await api(`/tasks/${t.id}`, "PUT", { enabled: false })).json()).next_run_at).toBeNull();
    expect((await (await api(`/tasks/${t.id}`, "PUT", { enabled: true })).json()).next_run_at).toBeGreaterThan(Date.now());
    expect((await api(`/tasks/${t.id}`, "PUT", { cron: "bad" })).status).toBe(400);
    expect((await (await api(`/tasks/${t.id}`, "PUT", { cron: "0 9 * * 1" })).json()).when).toBe("Mondays · 9:00 AM");

    // Listen for events, then run now.
    const ac = new AbortController();
    const res = await fetch(`${srv.url.href}api/events`, { signal: ac.signal });
    const reader = res.body!.getReader();
    const started = await api(`/tasks/${t.id}/run`, "POST");
    expect(started.status).toBe(202);
    // Run now hands back the run with its chat already made, so the app can open it and watch.
    const run = await started.json();
    expect(run.conversation_id).toBeGreaterThan(0);
    expect(db.messages(run.conversation_id)[0].content).toStartWith('Scheduled task "Digest":\nSum up\n\n');
    let got = "";
    const dec = new TextDecoder();
    while (!got.includes('"status":"ok"')) got += dec.decode((await reader.read()).value);
    ac.abort();
    expect(got).toContain('"type":"task_run"');
    expect(got).toContain(`"status":"running","summary":"","conversation_id":${run.conversation_id}`);
    expect(got).toContain(`{"type":"task_progress","conversation_id":${run.conversation_id},"delta":"All done."}`);

    const runs = await (await api(`/tasks/${t.id}/runs`)).json();
    expect(runs[0]).toMatchObject({ status: "ok", summary: "All done." });
    expect(db.messages(runs[0].conversation_id).map((m) => m.role)).toEqual(["user", "assistant"]);

    const today = await (await api("/today")).json();
    expect(today.done[0]).toMatchObject({ title: "Digest", status: "ok" });
    expect(today.upcoming[0].id).toBe(t.id);

    expect((await api(`/tasks/${t.id}`, "DELETE")).status).toBe(200);
    expect(store.tasks()).toHaveLength(0);
  } finally {
    srv.stop(true);
  }
});

test("a reminder's finished run points back at the chat it was set in", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const chat = db.createConversation("gork");
  const past = Date.now() - 1000;
  const t = store.create({ bot_id: "gork", title: "Stretch", prompt: "Stretch", action: "remind", cron: null, run_at: past, next_run_at: past, conversation_id: chat.id });
  await createScheduler(db, async () => ({ text: "" })).tick();
  expect(store.lastRun(t.id)).toMatchObject({ status: "ok", conversation_id: chat.id });
});

test("an app that connects mid-run gets the run and its progress so far, and the run drops out once done", async () => {
  const db = openDb(":memory:", { starters: true });
  let finish!: () => void;
  const held = new Promise<void>((r) => (finish = r));
  const chat: ChatFn = async function* () {
    yield { text: "Checked 3 of 10 sites. " };
    await held; // a long run, still going when the app connects
    yield { text: "Done." };
  };
  process.env.GORK_API_KEY = "test";
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, engine: scripted(chat), scheduler: false });
  const store = taskStore(db);
  const read = async (until: string) => {
    const ac = new AbortController();
    const reader = (await fetch(`${srv.url.href}api/events`, { signal: ac.signal })).body!.getReader();
    const dec = new TextDecoder();
    let got = "";
    while (!got.includes(until)) got += dec.decode((await reader.read()).value);
    ac.abort();
    return got;
  };
  try {
    const t = store.create({ bot_id: "mail", title: "Price watch", prompt: "Check prices", action: "run", cron: null, run_at: null, next_run_at: null });
    const run = await (await fetch(`${srv.url.href}api/tasks/${t.id}/run`, { method: "POST" })).json();
    while (!(liveSnapshot()[1] as any)?.rewind) await Bun.sleep(10); // the first words are in

    const got = await read('"rewind"');
    expect(got).toContain(`"type":"task_run"`);
    expect(got).toContain(`"status":"running"`);
    expect(got).toContain(`{"type":"task_progress","conversation_id":${run.conversation_id},"rewind":"Checked 3 of 10 sites. "}`);

    finish();
    while (store.lastRun(t.id)!.status === "running") await Bun.sleep(10);
    expect(liveSnapshot()).toEqual([]);
  } finally {
    finish();
    srv.stop(true);
  }
});

const tool = (name: string, args: object) => ({ id: "t" + Math.random(), name, arguments: JSON.stringify(args) });

test("a watch tells the user only when its condition comes true or what it finds changes, and stops at its end", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const gork = db.bot("gork")!;
  expect(runTaskTool(db, gork, tool("schedule_task", { title: "Disk", action: "watch", details: "Check / on the homelab", at: inAnHour() })).result).toContain("needs a condition");
  expect(runTaskTool(db, gork, tool("schedule_task", { title: "Disk", action: "watch", details: "Check / on the homelab", condition: "over 90% full", at: inAnHour() })).result).toContain("a watch task repeats");
  const made = runTaskTool(db, gork, tool("schedule_task", { title: "Disk", action: "watch", details: "Check / on the homelab", condition: "over 90% full", cron: "*/30 * * * *", bot: "homelab" }));
  expect(made.result).toContain("watching for: over 90% full");
  const id = made.card!.id;
  expect(store.task(id)).toMatchObject({ action: "run", condition: "over 90% full" });

  const answers = ["Disk is at 71%.\nWATCH: no — 71% used", "WATCH: yes — 93% used", "WATCH: yes — 93% used", "**WATCH: yes** — 95% used"];
  const prompts: string[] = [];
  const sched = createScheduler(db, async (_bot, convId) => (prompts.push(db.messages(convId)[0].content), { text: answers[prompts.length - 1] }));
  const seen: any[] = [];
  const off = events.on((e) => e.type === "task_run" && e.run.status !== "running" && seen.push(e.run));
  for (let i = 0; i < 4; i++) {
    store.update(id, { next_run_at: Date.now() - 1 });
    await sched.tick();
  }
  off();
  expect(seen.map((r) => [r.quiet, r.summary])).toEqual([[1, "Not yet: 71% used"], [0, "Yes: 93% used"], [1, "Yes: 93% used"], [0, "Yes: 95% used"]]);
  expect(seen[0].conversation_id).toBeNull(); // a quiet check's chat is gone
  expect(seen[1].conversation_id).toBeGreaterThan(0);
  expect(prompts[0]).toContain("This is the first check.");
  expect(prompts[1]).toContain("not yet. Found: 71% used");
  expect(prompts[2]).toContain("it was true. Found: 93% used");
  expect(runTaskTool(db, gork, tool("task_history", { id })).result).toContain("ok, nothing new · Yes: 93% used");

  // Past its end it stops instead of running.
  store.update(id, { until_at: Date.now() - 1, next_run_at: Date.now() - 1 });
  await sched.tick();
  expect(prompts).toHaveLength(4);
  expect(store.task(id)).toMatchObject({ enabled: 0, next_run_at: null });
  expect(watchVerdict("no verdict here")).toBeNull();
});

test("tasks are changed, paused, resumed and run now in place, not cancelled and made again", async () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const gork = db.bot("gork")!;
  const id = runTaskTool(db, gork, tool("schedule_task", { title: "Digest", action: "run", details: "Sum up my inbox", cron: "0 8 * * *", bot: "mail" })).card!.id;
  expect(runTaskTool(db, gork, tool("update_task", { id, cron: "30 9 * * 1-5", title: "Weekday digest" })).result).toContain('Updated #1 "Weekday digest": Weekdays · 9:30 AM');
  expect(runTaskTool(db, gork, tool("update_task", { id, condition: "x" })).result).toContain("only a watch task");
  expect(runTaskTool(db, gork, tool("update_task", { id })).result).toContain("nothing to change");
  expect(runTaskTool(db, db.bot("homelab")!, tool("pause_task", { id })).result).toContain("only change your own");
  expect(runTaskTool(db, gork, tool("pause_task", { id })).result).toBe('Paused #1 "Weekday digest".');
  expect(store.task(id)).toMatchObject({ enabled: 0, next_run_at: null });
  expect(runTaskTool(db, gork, tool("resume_task", { id })).result).toContain("Resumed #1");
  expect(store.task(id)!.next_run_at).toBeGreaterThan(Date.now());
  expect(runTaskTool(db, gork, tool("task_history", { id })).result).toContain("hasn't run yet");

  const ran: number[] = [];
  createScheduler(db, async (_b, convId) => (ran.push(convId), { text: "3 new mails" }));
  expect(runTaskTool(db, gork, tool("run_task_now", { id })).result).toContain("Started #1");
  while (!store.lastRun(id) || store.lastRun(id)!.status === "running") await Bun.sleep(5);
  expect(ran).toHaveLength(1);
  expect(runTaskTool(db, gork, tool("task_history", { id })).result).toContain("ok · 3 new mails");
});


test("a run's outcome and result line come from the bot's own last word, and the chat keeps the reply without it", async () => {
  expect(runResult("no verdict here")).toBeNull();
  expect(runResult("Hi\n**RESULT:** done — all 3 updated.")).toEqual({ outcome: null, line: "all 3 updated.", rest: "Hi" });
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  let text = "";
  const sched = createScheduler(db, async (_bot, id) => { db.addMessage(id, "assistant", text); return { text }; });
  const t = store.create({ bot_id: "homelab", title: "Refresh", prompt: "Refresh tags", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: null });
  const run = async (reply: string) => { text = reply; const r = (await sched.execute(t))!; return [r.status, r.outcome, r.summary, db.messages(r.conversation_id!).at(-1)!.content]; };
  expect(await run("I'll start by checking.\n\nRESULT: failed — No access to the manifests.")).toEqual(["ok", "failed", "No access to the manifests.", "I'll start by checking."]);
  expect(await run("RESULT: partly - 2 of 3 updated")).toEqual(["ok", "partly", "2 of 3 updated", "2 of 3 updated"]);
  expect(await run("Just a reply")).toEqual(["ok", null, "Just a reply", "Just a reply"]);
  expect(store.task(t.id)!.next_run_at).toBeNull(); // saying it couldn't isn't a crash: no retry
});

test("toggling a repeat off or on keeps its position in the list", () => {
  const db = openDb(":memory:", { starters: true });
  const store = taskStore(db);
  const a = store.create({ bot_id: "gork", title: "First", prompt: "A", action: "run", cron: "0 8 * * *", run_at: null, next_run_at: Date.now() + 60_000 });
  const b = store.create({ bot_id: "gork", title: "Second", prompt: "B", action: "run", cron: "0 9 * * *", run_at: null, next_run_at: Date.now() + 120_000 });
  const c = store.create({ bot_id: "gork", title: "Third", prompt: "C", action: "run", cron: "0 10 * * *", run_at: null, next_run_at: Date.now() + 180_000 });
  expect(store.views().map((t) => t.id)).toEqual([a.id, b.id, c.id]);
  store.setEnabled(a, false);
  expect(store.views().map((t) => t.id)).toEqual([a.id, b.id, c.id]);
  expect(store.tasks().map((t) => t.id)).toEqual([a.id, b.id, c.id]);
  store.setEnabled(a, true);
  expect(store.views().map((t) => t.id)).toEqual([a.id, b.id, c.id]);
});
