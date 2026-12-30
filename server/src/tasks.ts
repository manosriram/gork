import type { Bot, Db, TaskCard } from "./db";
import type { Tool, ToolCall } from "./types";
import { realDay } from "./everyday";
import { running as replies, type Approval } from "./shell";

export type Task = {
  id: number;
  bot_id: string;
  title: string;
  prompt: string;
  action: "remind" | "run";
  cron: string | null;
  run_at: number | null;
  next_run_at: number | null;
  enabled: number;
  created_at: number;
  conversation_id?: number | null; // the chat it was made in: a reminder opens there
  // A watch task: a run whose bot checks `condition` each time; it notifies only when that turns true or what it
  // finds changes (`last_result` keeps the last check), and stops after `until_at`.
  condition?: string | null;
  until_at?: number | null;
  last_result?: string | null;
};
export type TaskRun = {
  id: number;
  task_id: number;
  started_at: number;
  finished_at: number | null;
  status: "running" | "ok" | "error";
  outcome?: "partly" | "failed" | null; // the run finished (status ok) but its bot says the job isn't done, or only part of it
  summary: string;
  conversation_id: number | null;
  message_id?: number | null; // where in that chat it starts: the app scrolls there
  quiet?: number; // 1: a watch check with nothing new; the apps don't notify
};

// ---- Events: the app listens on /api/events to refresh and to show notifications ----

export type GorkEvent =
  | { type: "tasks_changed" }
  | { type: "task_run"; task: Task; run: TaskRun }
  // A running task's bot at work, so its chat can show it live: same fields as a chat stream's delta/rewind/step.
  | { type: "task_progress"; conversation_id: number; delta?: string; rewind?: string; step?: unknown }
  | { type: "approval"; approval: Approval }
  | { type: "approval_done"; id: string; approved: boolean }
  | { type: "google_changed" }
  | { type: "integrations_changed" }
  | { type: "chats_changed" } // a reply began or ended, or a chat got its short title, was renamed or deleted
  // A UPI payment to make in a UPI app (the phone opens it from a notification), and when it's over.
  | { type: "upi_pay"; id: string; url: string; amount: string; conversation_id: number }
  | { type: "upi_done"; id: string }
  | { type: "phone_request"; id: string; op: string; args: Record<string, unknown> }
  // A bot telling the user something now (notify tool); urgent: a heads-up / time-sensitive notification.
  | { type: "bots_changed" }
  | { type: "appearance"; mode?: string; light?: string; dark?: string } // the theme, picked in a chat, for the pages open now
  | { type: "suggestions_changed" } // new guesses at what the user asks next
  | { type: "notify"; title: string; body: string; urgent: boolean; bot_id: string; conversation_id: number };
const listeners = new Set<(e: GorkEvent) => void>();
export const events = {
  emit: (e: GorkEvent) => listeners.forEach((l) => l(e)),
  on: (l: (e: GorkEvent) => void) => (listeners.add(l), () => listeners.delete(l)),
};

// Each running task's progress so far, keyed by its chat, so an app that connects mid-run (or reconnects) catches up.
type Live = { task: Task; run: TaskRun; text: string; steps: { id: string }[] };
const live = new Map<number, Live>();
events.on((e) => {
  if (e.type === "task_run" && e.run.conversation_id && e.task.action === "run") {
    if (e.run.status === "running") live.set(e.run.conversation_id, { task: e.task, run: e.run, text: "", steps: [] });
    else live.delete(e.run.conversation_id);
  }
  const l = e.type === "task_progress" ? live.get(e.conversation_id) : undefined;
  if (!l || e.type !== "task_progress") return;
  if (e.delta !== undefined) l.text += e.delta;
  if (e.rewind !== undefined) l.text = e.rewind;
  const st = e.step as { id: string } | undefined;
  if (st) {
    const i = l.steps.findIndex((x) => x.id === st.id);
    if (i >= 0) l.steps[i] = st;
    else l.steps.push(st);
  }
});
/** Events that replay every running task's progress: a task_run "running", its text so far, then its steps. */
export const liveSnapshot = (): GorkEvent[] =>
  [...live.entries()].flatMap(([conversation_id, l]) => [
    { type: "task_run" as const, task: l.task, run: l.run },
    { type: "task_progress" as const, conversation_id, rewind: l.text },
    ...l.steps.map((step) => ({ type: "task_progress" as const, conversation_id, step })),
  ]);

// ---- Schedules ----

/** Next time a cron fires after `from`, in this machine's local time. Throws on a bad expression. */
export const nextCron = (cron: string, from = new Date()) => (Bun.cron.parse(cron, from) as Date).getTime();

/** Parses a one-time `at`: "2026-12-19T09:00" is local time; an offset or Z is respected. */
export function parseAt(at: string): number | string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at)) return `"${at}" isn't a time like 2026-12-19T09:00`;
  const t = new Date(at).getTime();
  if (Number.isNaN(t) || !realDay(at)) return `"${at}" isn't a valid time`;
  if (t < Date.now() - 60_000) return `${fmtTime(t)} has already passed`;
  return t;
}

const TIME_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const time = (h: number, m: number) => TIME_FMT.format(new Date(2000, 0, 1, h, m));
/** "Sat 19 Dec · 9:00 AM", with the year only when it isn't this year. */
export const fmtTime = (ms: number) => {
  const d = new Date(ms);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : ` ${d.getFullYear()}`;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${year} · ${time(d.getHours(), d.getMinutes())}`;
};
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ordinal = (n: number) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");

/** Plain-English schedule, e.g. "Every day · 8:00 AM", "Mondays · 9:00 AM", "Monthly · 1st · 9:00 AM". */
export function describe(t: Pick<Task, "cron" | "run_at">): string {
  if (!t.cron) return t.run_at ? `Once · ${fmtTime(t.run_at)}` : "Not scheduled";
  const [min, hour, dom, mon, dow] = t.cron.split(/\s+/);
  const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : null);
  const m = num(min), h = num(hour);
  if (m !== null && h !== null) {
    const at = time(h, m);
    if (dom === "*" && mon === "*") {
      if (dow === "*") return `Every day · ${at}`;
      if (dow === "1-5") return `Weekdays · ${at}`;
      if (dow === "0,6" || dow === "6,0") return `Weekends · ${at}`;
      if (/^[0-7](,[0-7])*$/.test(dow)) {
        const days = dow.split(",").map((d) => DAYS[Number(d) % 7]);
        return `${days.length === 1 ? days[0] : days.map((d) => d.slice(0, 3)).join(", ")} · ${at}`;
      }
    }
    if (num(dom) !== null && dow === "*") {
      if (mon === "*") return `Monthly · ${ordinal(num(dom)!)} · ${at}`;
      if (num(mon) !== null) return `Yearly · ${num(dom)} ${MONTHS[num(mon)! - 1]} · ${at}`;
    }
  }
  if (hour === "*" && dom === "*" && mon === "*" && dow === "*") {
    if (m !== null) return `Every hour · :${String(m).padStart(2, "0")}`;
    const step = min.match(/^\*\/(\d+)$/);
    if (step) return `Every ${step[1]} minutes`;
  }
  const hStep = hour.match(/^\*\/(\d+)$/);
  if (m !== null && hStep && dom === "*" && mon === "*" && dow === "*") return `Every ${hStep[1]} hours`;
  return `Custom (${t.cron})`;
}

/** Validates a schedule change; returns an error or the columns to store. */
export function checkSchedule(s: { cron?: unknown; at?: unknown }): string | { cron: string | null; run_at: number | null; next_run_at: number } {
  const hasCron = typeof s.cron === "string" && s.cron.trim() !== "";
  const hasAt = typeof s.at === "string" && s.at.trim() !== "";
  if (hasCron === hasAt) return "Give exactly one of cron (repeating) or at (one time)";
  if (hasCron) {
    const cron = (s.cron as string).trim().replace(/\s+/g, " ");
    try {
      return { cron, run_at: null, next_run_at: nextCron(cron) };
    } catch (e) {
      return (e as Error).message;
    }
  }
  const at = parseAt((s.at as string).trim());
  return typeof at === "string" ? at : { cron: null, run_at: at, next_run_at: at };
}

// ---- Storage ----

/** How a run went, in one word, for the strip of recent runs: quiet is a check with nothing new. */
export type RunMark = "running" | "done" | "quiet" | "partly" | "failed";
export const runMark = (r: Pick<TaskRun, "status" | "outcome" | "quiet">): RunMark =>
  r.status === "running" ? "running" : r.status === "error" || r.outcome === "failed" ? "failed" : r.outcome === "partly" ? "partly" : r.quiet ? "quiet" : "done";

export function taskStore(db: Db) {
  const q = db.raw;
  /** A task's last ten runs, oldest first. */
  const recent = (id: number) =>
    (q.query("SELECT status, outcome, quiet FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 10").all(id) as TaskRun[]).reverse().map(runMark);
  const task = (id: number) => q.query("SELECT * FROM tasks WHERE id = ?").get(id) as Task | null;
  const lastRun = (id: number) => q.query("SELECT * FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(id) as TaskRun | null;
  return {
    task,
    lastRun,
    tasks: () => q.query("SELECT * FROM tasks ORDER BY enabled DESC, COALESCE(next_run_at, 9e15), id").all() as Task[],
    /** Tasks as the app shows them. */
    view: (t: Task) => ({ ...t, when: describe(t), last: lastRun(t.id), recent: recent(t.id), running: running.has(t.id) }),
    /** All tasks with their latest run fetched in a single JOIN query (avoids N+1 per-task queries). */
    views: () => {
      const rows = q.query(`
        SELECT t.*,
               r.id AS r_id, r.started_at AS r_started_at, r.finished_at AS r_finished_at,
               r.status AS r_status, r.outcome AS r_outcome, r.summary AS r_summary,
               r.conversation_id AS r_conversation_id, r.message_id AS r_message_id, r.quiet AS r_quiet
        FROM tasks t
        LEFT JOIN (SELECT task_id, MAX(id) AS max_id FROM task_runs GROUP BY task_id) latest ON latest.task_id = t.id
        LEFT JOIN task_runs r ON r.id = latest.max_id
        ORDER BY t.enabled DESC, COALESCE(t.next_run_at, 9e15), t.id
      `).all() as any[];
      return rows.map((row) => {
        const { r_id, r_started_at, r_finished_at, r_status, r_outcome, r_summary, r_conversation_id, r_message_id, r_quiet, ...t } = row;
        const last: TaskRun | null = r_id != null ? {
          id: r_id, task_id: t.id, started_at: r_started_at, finished_at: r_finished_at,
          status: r_status, outcome: r_outcome, summary: r_summary,
          conversation_id: r_conversation_id, message_id: r_message_id, quiet: r_quiet,
        } : null;
        return { ...(t as Task), when: describe(t), last, recent: recent(t.id), running: running.has(t.id) };
      });
    },
    create: (t: Omit<Task, "id" | "enabled" | "created_at">) => {
      const row = q
        .query("INSERT INTO tasks (bot_id, title, prompt, action, cron, run_at, next_run_at, created_at, conversation_id, condition, until_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *")
        .get(t.bot_id, t.title, t.prompt, t.action, t.cron, t.run_at, t.next_run_at, Date.now(), t.conversation_id ?? null, t.condition ?? null, t.until_at ?? null) as Task;
      events.emit({ type: "tasks_changed" });
      return row;
    },
    update: (id: number, fields: Partial<Pick<Task, "title" | "prompt" | "cron" | "run_at" | "next_run_at" | "enabled" | "bot_id" | "condition" | "until_at" | "last_result">>) => {
      for (const [k, v] of Object.entries(fields)) q.run(`UPDATE tasks SET ${k} = ? WHERE id = ?`, [v as any, id]); // keys are fixed by the type
      events.emit({ type: "tasks_changed" });
      return task(id)!;
    },
    /** Pausing clears the next run; resuming a repeating task picks the next time from now. */
    setEnabled: (t: Task, on: boolean) => {
      const next = !on ? null : t.cron ? nextCron(t.cron) : t.run_at && t.run_at > Date.now() ? t.run_at : null;
      for (const [k, v] of [["enabled", on ? 1 : 0], ["next_run_at", next]] as const) q.run(`UPDATE tasks SET ${k} = ? WHERE id = ?`, [v, t.id]);
      events.emit({ type: "tasks_changed" });
      return task(t.id)!;
    },
    remove: (id: number) => {
      const gone = q.run("DELETE FROM tasks WHERE id = ?", [id]).changes > 0;
      if (gone) events.emit({ type: "tasks_changed" });
      return gone;
    },
    runs: (id: number, limit = 50) => q.query("SELECT * FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT ?").all(id, limit) as TaskRun[],
    runsSince: (ms: number) =>
      q.query("SELECT r.*, t.title, t.bot_id, t.action FROM task_runs r JOIN tasks t ON t.id = r.task_id WHERE r.started_at >= ? ORDER BY r.id DESC").all(ms),
  };
}

// ---- Tools bots use to schedule things ----

export const TASKS_GUIDE = `When the user wants something later or on repeat ("remind me…", "every Monday…", "tomorrow at 9…"), use schedule_task.
Use action "remind" for a plain reminder, "run" when a bot should actually do work at that time, and "watch" to keep checking something and tell the user only when it comes true or changes ("tell me when tickets open", "ping me if the disk goes over 90%"): give the condition, a repeating cron, and until when it makes sense. Times are the user's local time.
To change a task use update_task; pause_task, resume_task, run_task_now and stop_task do what they say, and task_history shows how its runs went. After scheduling, confirm in one short sentence.`;

export function taskTools(bot: Bot, bots: Bot[]): Tool[] {
  const botIds = bot.is_master ? bots.map((b) => b.id) : [bot.id];
  return [
    {
      type: "function",
      function: {
        name: "schedule_task",
        description: "Schedule a reminder or a task, once or on repeat.",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: 'Short name, e.g. "Pay rent" or "Morning inbox digest"' },
            action: { type: "string", enum: ["remind", "run", "watch"], description: "remind: notify the user with `details`. run: a bot does `details` and reports back. watch: a bot checks `details` each time and notifies only when `condition` comes true or what it finds changes." },
            details: { type: "string", description: "The reminder text, or full instructions for the bot (it won't see this chat)" },
            condition: { type: "string", description: 'For watch: what to look out for, e.g. "tickets for the Coldplay Mumbai show are on sale"' },
            until: { type: "string", description: 'For watch: stop checking after this local date-time, like "2026-12-31T23:59"' },
            cron: { type: "string", description: 'For repeating: 5-field cron in local time, e.g. "0 9 1 * *" = 9:00 on the 1st of every month' },
            at: { type: "string", description: 'For one time: local date-time like "2026-12-19T09:00"' },
            bot: { type: "string", enum: botIds, description: `Which bot runs it (default: ${bot.id})` },
          },
          required: ["title", "action", "details"],
        },
      },
    },
    {
      type: "function",
      function: { name: "list_tasks", description: "List scheduled reminders and tasks with their ids.", parameters: { type: "object", properties: {} } },
    },
    {
      type: "function",
      function: {
        name: "cancel_task",
        description: "Cancel (delete) a scheduled reminder or task.",
        parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] },
      },
    },
    {
      type: "function",
      function: {
        name: "update_task",
        description: "Change a task: only the fields given change. A new cron or at reschedules it.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "number" }, title: { type: "string" }, details: { type: "string" }, condition: { type: "string", description: "For a watch task" },
            cron: { type: "string" }, at: { type: "string" }, until: { type: "string", description: 'For a watch task; "" removes it' },
            bot: { type: "string", enum: botIds },
          },
          required: ["id"],
        },
      },
    },
    { type: "function", function: { name: "pause_task", description: "Pause a task until it's resumed.", parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } } },
    { type: "function", function: { name: "resume_task", description: "Resume a paused task from its next scheduled time.", parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } } },
    { type: "function", function: { name: "run_task_now", description: "Run a task now, outside its schedule.", parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } } },
    { type: "function", function: { name: "stop_task", description: "Stop a task's run that's going right now. It isn't retried; the next run is on schedule.", parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } } },
    {
      type: "function",
      function: {
        name: "task_history",
        description: "A task's last runs: when, whether they worked, and what they found.",
        parameters: { type: "object", properties: { id: { type: "number" }, limit: { type: "number", description: "Default 10, max 30" } }, required: ["id"] },
      },
    },
  ];
}

export const TASK_TOOL_NAMES = new Set(["schedule_task", "list_tasks", "cancel_task", "update_task", "pause_task", "resume_task", "run_task_now", "stop_task", "task_history"]);

/** For a bot on a scheduled or watch run: tell the user something now, without ending the run. */
export const notifyTool: Tool = {
  type: "function",
  function: {
    name: "notify",
    description: "Send the user a phone and Mac notification now and keep working. urgent only when it can't wait (it interrupts).",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, message: { type: "string" }, urgent: { type: "boolean" } },
      required: ["title", "message"],
    },
  },
};
export function runNotify(bot: Bot, call: ToolCall, conversationId: number): string {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  const title = String(a.title ?? "").trim().slice(0, 80), body = String(a.message ?? "").trim().slice(0, 500);
  if (!title || !body) return "Error: title and message are both required";
  events.emit({ type: "notify", title, body, urgent: a.urgent === true, bot_id: bot.id, conversation_id: conversationId });
  return `Notified${a.urgent === true ? " (urgent)" : ""}. Carry on; don't repeat it in your reply.`;
}

/** Starts a task's run now; set by the scheduler (none in tests without one). */
let runNow: ((t: Task) => void) | undefined;

/** How a watch check came out: the bot ends its reply with "WATCH: yes — …" or "WATCH: no — …". */
export function watchVerdict(text: string): { met: boolean; found: string } | null {
  const m = [...text.matchAll(/^\**WATCH:?\**\s*(yes|no)\b\**[\s—–:-]*(.*)$/gim)].at(-1);
  return m ? { met: m[1].toLowerCase() === "yes", found: m[2].trim().slice(0, 300) } : null;
}
const watchPrompt = (t: Task) => {
  const last = t.last_result ? (JSON.parse(t.last_result) as { met: boolean; found: string; at: number }) : null;
  return [
    `Watch task "${t.title}": ${t.prompt}`,
    `Check whether this is true now: ${t.condition}`,
    last ? `Last check (${fmtTime(last.at)}): ${last.met ? "it was true" : "not yet"}. Found: ${last.found}` : "This is the first check.",
    `Do the check, then end your reply with one line: "WATCH: yes — <what you found, in one line>" if it's true now, or "WATCH: no — <what you found>" if not. Say what you found the same way each time, so a change shows.`,
  ].join("\n");
};

/** How a run came out: the bot ends its reply with "RESULT: done — …" (or partly, failed). `rest` is the reply without that line. */
export function runResult(text: string): { outcome: "partly" | "failed" | null; line: string; rest: string } | null {
  const m = [...text.matchAll(/^[*_ ]*RESULT:?[*_ ]*(done|partly|failed)\b[*_]*[ \t—–:-]*(.*)$/gim)].at(-1);
  if (!m) return null;
  const word = m[1].toLowerCase();
  return {
    outcome: word === "done" ? null : (word as "partly" | "failed"),
    line: m[2].replace(/[*_ ]+$/, "").slice(0, 300),
    rest: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim(),
  };
}

/** What a run's bot is told: the task, and that no one is there to ask.
 *  The apps show it as the repeat, not as something you wrote: they know it by its first line. */
export function runPrompt(t: Task): string {
  return [
    t.condition ? watchPrompt(t) : `Scheduled task "${t.title}":\n${t.prompt}`,
    "No one is watching this run, and you have the user's OK for everything it needs: don't stop to ask, finish the job. When a choice comes up, pick sensibly, and say in your reply what you picked and why.",
    t.condition ? "" : 'End your reply with one line, "RESULT: done — <what came of it, in one plain sentence>". Write "partly" instead of "done" if some of the job didn\'t get done, or "failed" if you couldn\'t do it or stopped before doing it.',
  ].filter(Boolean).join("\n\n");
}

/** Runs a task tool call. Returns the text the model sees and, for new tasks, a card for the chat. */
export function runTaskTool(db: Db, bot: Bot, call: ToolCall, conversationId?: number): { result: string; card?: TaskCard } {
  const store = taskStore(db);
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  if (call.name === "list_tasks") {
    const all = store.tasks();
    if (!all.length) return { result: "No tasks scheduled." };
    return {
      result: all
        .map((t) => `#${t.id} "${t.title}" (${t.condition ? "watch" : t.action}, ${t.bot_id}) · ${describe(t)}${t.condition ? ` · watching for: ${t.condition}${t.until_at ? ` until ${fmtTime(t.until_at)}` : ""}` : ""}${t.enabled ? "" : " · paused"}${t.next_run_at ? ` · next ${fmtTime(t.next_run_at)}` : " · done"}`)
        .join("\n"),
    };
  }
  if (call.name === "cancel_task") {
    const t = store.task(Number(args.id));
    if (!t) return { result: `Error: no task #${args.id}` };
    store.remove(t.id);
    return { result: `Cancelled #${t.id} "${t.title}".` };
  }
  if (["update_task", "pause_task", "resume_task", "run_task_now", "stop_task", "task_history"].includes(call.name)) {
    const t = store.task(Number(args.id));
    if (!t) return { result: `Error: no task #${args.id}; list_tasks shows them` };
    if (!bot.is_master && t.bot_id !== bot.id) return { result: "Error: you can only change your own tasks" };
    switch (call.name) {
      case "pause_task":
        if (!t.enabled) return { result: `#${t.id} "${t.title}" is already paused.` };
        store.setEnabled(t, false);
        return { result: `Paused #${t.id} "${t.title}".` };
      case "resume_task": {
        if (t.enabled) return { result: `#${t.id} "${t.title}" isn't paused.` };
        const on = store.setEnabled(t, true);
        return { result: on.next_run_at ? `Resumed #${t.id} "${t.title}". Next: ${fmtTime(on.next_run_at)}.` : `Resumed #${t.id}, but its one time has passed; give it a new time with update_task.` };
      }
      case "run_task_now":
        if (!runNow) return { result: "Error: the scheduler isn't running here, so tasks can't run now" };
        if (!t.cron) store.update(t.id, { next_run_at: null }); // a one-time task counts as done after this
        runNow(t);
        return { result: `Started #${t.id} "${t.title}". ${t.action === "remind" ? "The reminder goes out now." : "It runs in its own chat; the user is told when it's done."}` };
      case "stop_task": {
        const run = db.raw.query("SELECT conversation_id FROM task_runs WHERE task_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1").get(t.id) as { conversation_id: number | null } | null;
        const stop = run?.conversation_id != null ? replies.get(run.conversation_id) : undefined;
        if (!stop) return { result: `#${t.id} "${t.title}" isn't running.` };
        if (run!.conversation_id === conversationId) return { result: "Error: that's this run; just finish your reply" };
        stop.abort();
        return { result: `Stopped #${t.id} "${t.title}".` };
      }
      case "task_history": {
        const runs = store.runs(t.id, Math.min(30, Math.max(1, Number(args.limit) || 10)));
        if (!runs.length) return { result: `#${t.id} "${t.title}" hasn't run yet.${t.next_run_at ? ` Next: ${fmtTime(t.next_run_at)}.` : ""}` };
        return { result: [`#${t.id} "${t.title}", newest first:`, ...runs.map((r) => `${fmtTime(r.started_at)} · ${r.status === "ok" ? (r.quiet ? "ok, nothing new" : r.outcome ?? "ok") : r.status}${r.summary ? ` · ${r.summary.replace(/\s+/g, " ").slice(0, 200)}` : ""}`)].join("\n") };
      }
    }
    // update_task
    const fields: Parameters<typeof store.update>[1] = {};
    for (const [k, col] of [["title", "title"], ["details", "prompt"], ["condition", "condition"]] as const)
      if (typeof args[k] === "string" && (args[k] as string).trim()) fields[col] = (args[k] as string).trim().slice(0, k === "title" ? 80 : 4000);
    if (fields.condition && !t.condition) return { result: "Error: only a watch task has a condition; schedule a new watch task instead" };
    if (args.cron !== undefined || args.at !== undefined) {
      const sched = checkSchedule(args);
      if (typeof sched === "string") return { result: `Error: ${sched}` };
      Object.assign(fields, sched, { enabled: 1 });
    }
    if (args.until !== undefined) {
      if (args.until === "") fields.until_at = null;
      else {
        const u = parseAt(String(args.until));
        if (typeof u === "string") return { result: `Error: until: ${u}` };
        fields.until_at = u;
      }
    }
    if (args.bot !== undefined) {
      if (!bot.is_master && args.bot !== bot.id) return { result: "Error: you can only schedule tasks for yourself" };
      if (!db.bot(String(args.bot))) return { result: `Error: no bot "${args.bot}"` };
      fields.bot_id = String(args.bot);
    }
    if (!Object.keys(fields).length) return { result: "Error: nothing to change; give title, details, condition, cron, at, until or bot" };
    const u = store.update(t.id, fields);
    return { result: `Updated #${u.id} "${u.title}": ${describe(u)}${u.next_run_at ? `. Next: ${fmtTime(u.next_run_at)}` : ""}.`, card: { id: u.id, title: u.title, action: u.action, when: describe(u) } };
  }
  // schedule_task
  const title = typeof args.title === "string" ? args.title.trim().slice(0, 80) : "";
  const details = typeof args.details === "string" ? args.details.trim() : "";
  if (!title || !details) return { result: "Error: title and details are required" };
  if (args.action !== "remind" && args.action !== "run" && args.action !== "watch") return { result: 'Error: action must be "remind", "run" or "watch"' };
  const watch = args.action === "watch";
  const condition = typeof args.condition === "string" ? args.condition.trim().slice(0, 1000) : "";
  if (watch && !condition) return { result: "Error: a watch task needs a condition: what to look out for" };
  if (watch && typeof args.cron !== "string") return { result: 'Error: a watch task repeats: give a cron, like "*/30 * * * *" for every half hour' };
  let until_at: number | null = null;
  if (watch && typeof args.until === "string" && args.until.trim()) {
    const u = parseAt(args.until.trim());
    if (typeof u === "string") return { result: `Error: until: ${u}` };
    until_at = u;
  }
  const owner = args.bot === undefined ? bot.id : String(args.bot);
  if (!bot.is_master && owner !== bot.id) return { result: "Error: you can only schedule tasks for yourself" };
  if (!db.bot(owner)) return { result: `Error: no bot "${owner}"` };
  const sched = checkSchedule(args);
  if (typeof sched === "string") return { result: `Error: ${sched}` };
  // A watch is a run with a condition.
  const t = store.create({ bot_id: owner, title, prompt: details, action: watch ? "run" : (args.action as Task["action"]), ...sched, conversation_id: conversationId && !db.conversation(conversationId)?.incognito ? conversationId : null, condition: watch ? condition : null, until_at });
  const when = describe(t);
  return {
    result: `Scheduled #${t.id} "${t.title}": ${when}${watch ? `, watching for: ${condition}${until_at ? ` until ${fmtTime(until_at)}` : ""}` : ""}. Next: ${fmtTime(t.next_run_at!)}.`,
    card: { id: t.id, title: t.title, action: t.action, when },
  };
}

// ---- Scheduler ----

const running = new Set<number>(); // task ids being run right now
const RETRY_MINUTES = [2, 10, 30]; // a failed run is retried this many times before waiting for its next regular time

/** Runs a bot on `prompt` in a fresh conversation; returns its reply (or error). Injected by main.ts. */
export type RunBot = (bot: Bot, conversationId: number, taskId: number) => Promise<{ text: string; error?: string; stopped?: boolean; final?: boolean /* an error that isn't retried */ }>;

export function createScheduler(db: Db, runBot: RunBot) {
  const store = taskStore(db);

  async function execute(t: Task): Promise<TaskRun | null> {
    if (running.has(t.id)) return null;
    running.add(t.id);
    const q = db.raw;
    const bot = db.bot(t.bot_id);
    let status: TaskRun["status"] = "ok";
    let summary = t.prompt;
    // A reminder points back at the chat it was set in (if that chat is still there); a run gets its own,
    // made before the run is announced so the app can open it (and watch it) right away.
    let conversationId: number | null = t.conversation_id && db.conversation(t.conversation_id) ? t.conversation_id : null;
    let messageId: number | null = null;
    if (t.action === "run" && bot?.enabled) {
      conversationId = db.createConversation(bot.id, t.title).id;
      messageId = db.addMessage(conversationId, "user", runPrompt(t)).id;
    }
    let quiet = 0;
    let outcome: TaskRun["outcome"] = null;
    let final = false;
    let run = q
      .query("INSERT INTO task_runs (task_id, started_at, status, conversation_id, message_id) VALUES (?, ?, 'running', ?, ?) RETURNING *")
      .get(t.id, Date.now(), conversationId, messageId) as TaskRun;
    events.emit({ type: "task_run", task: t, run });
    try {
      if (t.action === "run") {
        if (!bot) throw new Error("Its skill was deleted");
        if (!bot.enabled) quiet = 1; // the user turned it off, so they know: in the history, but no notification each time
        if (!bot.enabled) throw new Error(`The ${bot.name} skill is turned off, so this didn't run.`);
        const out = await runBot(bot, conversationId!, t.id);
        summary = out.text || out.error || "Finished without a reply.";
        if (out.error) status = "error", summary = out.final ? out.error : summary;
        final = !!out.final;
        // ponytail: a stop is saved as an error (the table's CHECK allows no other status); it isn't retried.
        if (out.stopped) { status = "error"; summary = "Stopped by you." }
        // The history and the notification get the bot's own last word on how it went; the chat keeps the reply without it.
        const res = !t.condition && status === "ok" ? runResult(out.text) : null;
        if (res) {
          outcome = res.outcome;
          summary = res.line || res.rest || summary;
          q.run("UPDATE messages SET content = ? WHERE conversation_id = ? AND role = 'assistant' AND content = ?", [res.rest || res.line || out.text, conversationId, out.text]);
        }
        // A watch tells the user only when its condition comes true, or what it finds changes while it's true.
        const v = t.condition && status === "ok" ? watchVerdict(out.text) : null;
        if (v) {
          const last = t.last_result ? (JSON.parse(t.last_result) as { met: boolean; found: string }) : null;
          const news = v.met && (!last?.met || last.found !== v.found);
          store.update(t.id, { last_result: JSON.stringify({ ...v, at: Date.now() }) });
          summary = `${v.met ? "Yes" : "Not yet"}: ${v.found}`;
          if (!news) {
            // Nothing to tell: no notification, and its chat goes (the run keeps what it found).
            quiet = 1;
            db.raw.run("DELETE FROM conversations WHERE id = ?", [conversationId]);
            conversationId = messageId = null;
          }
        }
      }
    } catch (e) {
      status = "error";
      summary = (e as Error).message;
    } finally {
      running.delete(t.id);
    }
    run = q
      .query("UPDATE task_runs SET finished_at = ?, status = ?, summary = ?, conversation_id = ?, message_id = ?, quiet = ?, outcome = ? WHERE id = ? RETURNING *")
      .get(Date.now(), status, summary.slice(0, 2000), conversationId, messageId, quiet, outcome, run.id) as TaskRun;
    if (status === "error" && summary !== "Stopped by you." && !final && bot?.enabled) scheduleRetry(t);
    events.emit({ type: "task_run", task: store.task(t.id) ?? t, run });
    events.emit({ type: "tasks_changed" });
    return run;
  }

  function scheduleRetry(t: Task) {
    const recent = store.runs(t.id, RETRY_MINUTES.length + 1);
    const failures = recent.findIndex((r) => r.status !== "error");
    const streak = failures === -1 ? recent.length : failures;
    if (streak > RETRY_MINUTES.length) return; // gave up: wait for the next regular time
    const retryAt = Date.now() + RETRY_MINUTES[streak - 1] * 60_000;
    const current = store.task(t.id);
    if (current?.enabled) store.update(t.id, { next_run_at: Math.min(current.next_run_at ?? Infinity, retryAt) });
  }

  /** Runs everything due. Each due task's next time is set before it runs, so a slow run never fires twice. */
  async function tick(now = Date.now()) {
    const due = db.raw.query("SELECT * FROM tasks WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?").all(now) as Task[];
    const runs: Promise<unknown>[] = [];
    for (const t of due) {
      if (running.has(t.id)) continue;
      // A watch past its end stops instead of running.
      if (t.until_at && now > t.until_at) {
        store.update(t.id, { enabled: 0, next_run_at: null });
        continue;
      }
      let next: number | null = null;
      if (t.cron) {
        try {
          next = nextCron(t.cron, new Date(Math.max(now, t.next_run_at!))); // missed runs while offline collapse into one
        } catch {}
      }
      store.update(t.id, { next_run_at: next });
      runs.push(execute(t));
    }
    await Promise.all(runs);
  }

  /** Runs left 'running' by a crash or restart are marked failed. Only watch checks go again by themselves: they just
   *  look. Any other run may have sent, bought or changed something already, so going again is up to the user. */
  function recover() {
    const stale = db.raw.query("SELECT * FROM task_runs WHERE status = 'running'").all() as TaskRun[];
    for (const r of stale) {
      const t = store.task(r.task_id);
      const again = !!t?.condition && !!t.enabled;
      db.raw.run("UPDATE task_runs SET status = 'error', finished_at = ?, summary = ? WHERE id = ?", [Date.now(), `Interrupted: Gork restarted during this run.${again ? " Checking again." : " Run it again if it's still needed."}`, r.id]);
      if (again) store.update(t.id, { next_run_at: Date.now() });
    }
  }

  runNow = (t) => void execute(t);
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    tick,
    execute,
    start(everyMs = 15_000) {
      recover();
      void tick();
      timer = setInterval(() => void tick(), everyMs);
      timer.unref?.(); // never keeps the process alive on its own
    },
    stop: () => clearInterval(timer),
  };
}
