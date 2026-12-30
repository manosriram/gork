import type { Bot, Db, Delegation, Message, PlanStep, Step, TaskCard, ToolRecord } from "./db";
import type { FileRef } from "./phone";
import type { Tool, ToolCall } from "./types";
import { immich, namedPeople, photoForModel, photosTool, runPhotosTool } from "./photos";
import { runSearchChats, searchChatsTool } from "./history";
import { ASK_GUIDE, askTool, runAskUser } from "./ask";
import { manyMemories, MEMORY_TOOL_NAMES, memoryGuide, memoryTools, recallTool, runMemoryTool, runWebTool, WEB_GUIDE, WEB_TOOL_NAMES, webSecrets, webTools, type WebCache } from "./web";
import { listModels, modelFor, provider } from "./providers";
import { chatKey, engineFor, eraseSession, modelsOf } from "./agents/registry";
import type { Toolbox } from "./agents/mcpserve";
import { runAgent, seedText } from "./agents/turn";
import type { Engine, PermissionAsk } from "./agents/types";
import { BROWSER_GUIDE, BROWSER_TOOL_NAMES, browserTools, hasBrowser, LOOK_GUIDE, lookTool, payTool, runBrowserTool } from "./browser";
import { hasPayments, paymentGuide } from "./payments";
import { CALENDAR_TOOL_NAMES, calendarGuide, calendarTools, hasCalendar, runCalendarTool } from "./google";
import { hasEmail, MAIL_TOOL_NAMES, mailGuide, mailTools, runMailTool } from "./mail";
import { approvals, unattended, healthTool, runHealth, runShellTool, SHELL_GUIDE, shellTool, type ShellCard } from "./shell";
import { FILE_TOOL_LABELS, FILE_TOOL_NAMES, fileTools, runFileTool } from "./filetools";
import { backupsTool, runBackups } from "./backups";
import { driveTool, hasDrive, runDriveTool } from "./drive";
import { GDRIVE_LABELS, gdriveGuide, gdriveTools, isGdriveTool, runGdriveTool } from "./gdrive";
import { chatsTool, runChatsTool, runSettingsTool, settingsTool } from "./app";
import { botsTool, runBotsTool } from "./bots";
import { EVERYDAY_TOOL_LABELS, EVERYDAY_TOOL_NAMES, everydayTools, runEverydayTool } from "./everyday";
import { fileAt, fileForModel, hasPhone, isPicture, PHONE_GUIDE, PHONE_TOOL_NAMES, pictureForModel, pictureGuide, phoneTools, runPhoneTool, spendingTool } from "./phone";
import { isSwiggyTool, runSwiggyTool, SWIGGY_GUIDE, swiggyProblem, swiggyTools } from "./swiggy";
import { notifyTool, runNotify, runTaskTool, TASK_TOOL_NAMES, TASKS_GUIDE, taskTools } from "./tasks";
import type { Trace } from "./trace";

/** What a scheduled run may use up before it's stopped: no one is watching it. */
export const UNATTENDED = { minutes: 45, calls: 200 };

const FINISH_GUIDE = `Keep going until the task is completely done. Don't stop halfway, don't ask the user to say "continue",
and only ask a question when you truly can't proceed without the answer.
Match the effort to the ask: a quick question gets the one or two checks that answer it, then the answer. Prefer one command that gets everything over several small ones.
Don't widen the scope: no extra hosts, services or follow-up checks the user didn't ask for. Mention anything worth a closer look in a line, and let them ask.
If you have update_plan, use it only when a job has 3 or more real steps (a booking, sorting an inbox): set the checklist first, then tick steps off as you go.`;

const DELEGATE_GUIDE = `You are the router. The user set up the bots listed in the delegate tool for their areas, and each bot owns its task from start to end.
When a request needs a skill (browser for websites, tickets and bookings; email; calendar; machines for commands and server health or load; phone; photos; files for the home file server (find, share, save, move files); google for files in Google Drive, public links to them, and writing Google Docs and Sheets; swiggy for everything on Swiggy: meals and reorders, Instamart groceries and Dineout table bookings; tools for converting files, PDFs, video, zips, QR codes, spreadsheets, downloads, maths, units, time zones, weather and spending) and a listed bot's name and description fit it, delegate to that bot right away: just pick the bot. A skill is a bot's means, not its job: a finance bot with the files skill is for money questions, not every file search. The user's message goes to it exactly as they wrote it; don't look anything up or start the work first. When the message asks for several things that different bots (or you) handle, give each bot only its own part, and put the parts together in your reply. The bot hasn't seen this chat, so when the message refers back to it ("give its logs", "the second one"), say what it refers to in context.
When several bots fit, pick the one whose description fits best.
Having the tools yourself doesn't make a request yours: when a bot's name or description names what the request is about (texts on the phone → the phone bot, the homelab → the homelab bot), delegate to it. The same goes for a field of knowledge: when a bot's description names one (programming → a programming bot, health → a doctor bot), questions in that field go to it even when they need no skill. That is the only way your own work moves: looking things up (news, scores, facts, weather) and anything you can write yourself (plans, itineraries, advice) stay with you unless a bot's description names that field. A bot described by what it uses (the web, a browser, tools) owns no field.
Do it yourself when no listed bot's description fits the request (you have the tools for that), or the request needs no skill and no bot owns its subject (answering, web search, time-based reminders). A reminder tied to a place ("when I reach X", "when I leave home") needs the phone: delegate it to the bot with the phone skill.
News, scores, prices and other current facts are a web search, not a website job: look them up yourself, and don't hand them to a browser bot because a page wouldn't load. Weather goes to whoever has the weather tool (the tools skill), else web search.
Those are the only bots there are: never delegate to one that isn't listed, and don't create or suggest new bots unless the user asks.
When the user asks to change the bots themselves (add, remove, rename, recolour, change skills or model), use manage_bots, not delegate. Everything about the app itself is yours to change, never a bot's: app_settings for the default model, a CLI's model list, status or installation, the theme and what's connected; manage_chats for chats; the task tools for repeats; remember, update_memory and forget for saved facts. Do it when asked instead of saying where the setting is.
To the user there is only you: they know the bots as your skills, and a bot's skills as its tools. In replies say "the Homelab skill", never "bot".
When a saved fact says which skill to use for questions like this one, use that skill.
When the whole message went to one bot, its answer goes to the user as your reply: end there, without repeating it.`;

// Every bot but Gork: the description is the job; skills are the means, not a wider remit.
const ROLE_GUIDE = `Stay strictly within your role as the description above sets it. Your tools serve that role; they don't widen it.
When asked what you do, describe your role in a sentence or two, without listing tools or other areas.
If a request is clearly outside your role, don't do it: say in one line that it isn't something this skill covers and that they can ask it in a new chat.
The user sees one assistant, Gork, and knows you as one of its skills: answer as Gork, don't introduce yourself by another name, and don't mention bots.`;

// Package tracking is "find only": what the user's mail and texts say, with links; no tracking sites opened.
const TRACKING_GUIDE = `Package tracking: to find orders and deliveries, search mail (shipped, dispatched, out for delivery, tracking, AWB) and texts (phone_messages) from the last few weeks.
List each shipment, newest first: the store and item, the courier, the tracking number, and the latest status the messages give, with the tracking link from the message itself; when there isn't one, link https://t.17track.net/en#nums=<number>. Don't open tracking sites yourself.`;

export type Send = (event: object) => void;
type TurnOpts = {
  db: Db;
  engine?: Engine; // instead of the one the bot's model runs on (tests)
  bot: Bot;
  conversationId: number;
  send: Send;
  signal?: AbortSignal;
  trace?: Trace;
  scheduled?: boolean; // a task run: the bot can notify the user mid-run; nothing waits for their OK
  budget?: Budget; // a scheduled run's, shared with the bots it hands work to
  onCall?: () => unknown; // before each tool call
};
type Budget = { calls: number; over?: string; stop: AbortController };

// The skills that come with tools, and whether a bot has each.
const TOOL_SKILLS: Record<string, (b: Bot) => boolean> = { browser: (b) => hasBrowser(b), email: (b) => hasEmail(b), calendar: (b) => hasCalendar(b), machines: (b) => hasShell(b), phone: (b) => hasPhone(b), photos: (b) => !!b.is_master || b.skills.includes("photos"), files: (b) => !!b.is_master || b.skills.includes("files"), google: (b) => !!b.is_master || b.skills.includes("google"), tools: (b) => !!b.is_master || b.skills.includes("tools"), swiggy: (b) => b.skills.includes("swiggy") }; // only bots you gave it, not Gork: it spends money
// The Tools skill: everyday utilities. Gork has them until a bot takes the skill, like Photos.
const UTILITY_TOOLS = [...fileTools, ...everydayTools, spendingTool, healthTool];
const canDo = (b: Bot) => Object.keys(TOOL_SKILLS).filter((k) => TOOL_SKILLS[k](b));

function delegateTool(bots: Bot[]): Tool {
  const list = bots
    .map((b) => `- ${b.id} (${b.name}), can use: ${canDo(b).join(", ") || "no tools (only writing, reminders and web reading)"}: ${b.use_for ? `${b.use_for}. ` : ""}${b.persona.slice(0, 160)}`)
    .join("\n");
  return {
    type: "function",
    function: {
      name: "delegate",
      description: `Hand the user's message, as they wrote it, to a specialist bot and get its answer back.\nBots:\n${list}`,
      parameters: {
        type: "object",
        properties: {
          bot: { type: "string", enum: bots.map((b) => b.id), description: "Which bot" },
          needs: { type: "array", items: { type: "string", enum: Object.keys(TOOL_SKILLS) }, description: "Skills the task needs; empty if none" },
          part: { type: "string", description: "Only when the message also asks for things other bots or you handle: this bot's part, in the user's words, with any instructions the message gives for it and nothing added (no new conditions or steps). Empty: the bot gets the whole message." },
          context: { type: "string", description: "Only when the message leans on earlier messages in this chat (it, that, its logs, the second one): one or two sentences saying what it refers to, using only what the chat says. Empty when the message stands on its own." },
        },
        required: ["bot", "needs"],
      },
    },
  };
}

const now = () => {
  const d = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `Current time: ${d.toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })} (${tz}).`;
};

/** A bot's instructions: who it is, then how to use what it has. Nothing here may change from turn to turn, or the CLI
 *  starts its session over: the time goes with each message instead (`context`, saved with it). */
export function systemPrompt(bot: Bot, o: { guide?: string; mail?: string; calendar?: string; extra?: string[]; own?: (k: string) => boolean } = {}): string {
  const own = o.own ?? ((k: string) => TOOL_SKILLS[k](bot));
  return [bot.persona, ...(o.extra ?? []), o.guide, own("machines") ? SHELL_GUIDE : undefined, o.mail, o.calendar, own("browser") ? BROWSER_GUIDE : undefined, TASKS_GUIDE, FINISH_GUIDE].filter(Boolean).join("\n\n");
}

const OLD_RESULT = 400;

/** A user message as the model reads it: its text, then its files (pictures the model sees are named, the rest read). */
function userText(m: Message, pictures?: Map<string, string>): string {
  return [m.content, ...(m.files ?? []).map((f) => (pictures?.has(f.url) ? `[Attached picture: ${f.name}. Link: ${f.url}]` : fileForModel(f)))].filter(Boolean).join("\n\n");
}

/** Whether an agent CLI's model takes pictures (Settings › Pictures can force it on or off). */
async function agentVision(db: Db, e: Engine, id: string): Promise<boolean> {
  const pick = db.getSetting("vision");
  if (pick === "on" || pick === "off") return pick === "on";
  if (e.id === "opencode") return !!(await listModels(db, provider(db.getSetting("provider"))).catch(() => [])).find((m) => m.id === id)?.vision;
  return !!(await modelsOf(e).catch(() => [])).find((m) => m.id === id)?.vision;
}

/** What one tool call gave: the model's result, and what goes with the saved reply (`saved: false`: not a record). */
type Out = { result: string; saved?: string | false; card?: ShellCard; files?: FileRef[]; delegation?: Delegation; task?: TaskCard; images?: string[] };
const short = (result: string): Out => ({ result, saved: result.length > 2000 ? result.slice(0, 2000) + "\n… (shortened)" : result });

/** Tools that only read: calls of these run at once. */
export const READ_ONLY = new Set([
  "web_search", "web_fetch", "email_search", "email_read", "email_thread", "email_mailboxes", "email_attachment", "calendar_events", "calendar_busy", "calendar_free_slots",
  "calculate", "convert_units", "world_time", "weather", "photos", "server_health", "list_tasks", "task_history", "recall", "search_chats",
  "phone_messages", "phone_notifications", "phone_contacts", "phone_calendar", "phone_files", "phone_spending",
  "gdrive_search", "gdrive_recent", "gdrive_storage", "gdrive_read", "gdrive_info", "gdrive_get", "gdrive_sheet_read",
]);
// Calls in one area touch the same thing (a mail connection, the calendar, the phone, the tab, the tasks).
const area = (c: ToolCall) => {
  if (c.name === "delegate") {
    try { return `delegate:${JSON.parse(c.arguments || "{}").bot}`; } catch { return "delegate"; }
  }
  return /^(email|calendar|phone|browser|gdrive)_/.exec(c.name)?.[1] ?? (TASK_TOOL_NAMES.has(c.name) ? "tasks" : c.name);
};
/** Whether `call` has to wait for the earlier call `before`, still running: CLIs send several at once. Hand-offs to different bots don't wait
 *  for each other, and writes always go one at a time, in order. */
export function mustWait(call: ToolCall, before: ToolCall): boolean {
  const write = (c: ToolCall) => !READ_ONLY.has(c.name);
  if (area(call) === area(before) && (write(call) || write(before))) return true;
  return write(call) && write(before) && call.name !== "delegate" && before.name !== "delegate";
}

// The most of each tool's result the model sees this turn. Browser results are a page snapshot plus a header.
const CAPS: Record<string, number> = { web_fetch: 16_000, shell: 13_000, server_health: 13_000, email_read: 9_000, delegate: 12_000 };
const CAP = 12_000;
export function capResult(name: string, text: string): string {
  const cap = name.startsWith("browser_") ? 24_000 : CAPS[name] ?? CAP;
  return text.length <= cap ? text : `${text.slice(0, cap)}\n… (cut off: ${text.length - cap} more characters)`;
}

/** Does `part` carry most (70%+) of the words of `whole`? */
export function mostOf(part: string, whole: string): boolean {
  const words = (t: string) => new Set(t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const w = words(whole), p = words(part);
  return w.size > 0 && [...w].filter((x) => p.has(x)).length / w.size >= 0.7;
}

// ---- A checklist for long jobs, shown beside the steps ----

const planTool: Tool = {
  type: "function",
  function: {
    name: "update_plan",
    description: "Show the user a short checklist of the job's steps, and update it as you go. Send the whole list each time.",
    parameters: {
      type: "object",
      properties: { steps: { type: "array", items: { type: "object", properties: { title: { type: "string" }, status: { type: "string", enum: ["pending", "doing", "done"] } }, required: ["title", "status"] } } },
      required: ["steps"],
    },
  },
};
function readPlan(call: ToolCall): PlanStep[] | string {
  let a: any;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  const steps = (Array.isArray(a.steps) ? a.steps : [])
    .slice(0, 12)
    .map((x: any) => ({ title: String(x?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 80), status: ["pending", "doing", "done"].includes(x?.status) ? x.status : "pending" }))
    .filter((x: PlanStep) => x.title);
  return steps.length ? steps : "Error: give steps, each with a title and a status (pending, doing or done)";
}

/** A reply being written: what it was asked, and its tool calls so far (no result yet: still running). */
type Job = { asked: string; calls: { call: ToolCall; result?: string }[]; signal?: AbortSignal };
/** Replies being written now, by chat. A reply is saved only when it ends, so one that starts meanwhile (you ask how a
 *  hand-off is going) can't see it in the history: it's told about it, or it would do the same work again. */
const jobs = new Map<number, Set<Job>>();
function jobGuide(j: Job): string {
  const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);
  const calls = j.calls.slice(-15).map(({ call, result }) => `- ${call.name} ${cut(call.arguments, 800)} → ${result === undefined ? "still running" : cut(result, OLD_RESULT)}`);
  return `${j.signal?.aborted ? "You were stopped part-way through" : "You are already working, in a separate reply that goes on by itself, on"} this earlier message in this chat: "${cut(j.asked, 500)}"
${calls.length ? `Done for it so far:\n${calls.join("\n")}` : "It has only just started."}
Never start that work again or repeat its steps. Answer only the user's latest message. If it asks how that work is going, check what's there (the running process, the files) without changing anything, and report it.`;
}

/** The stored summary (from when the server folded long chats itself) and the messages after it, or after a fresh start. */
function stored(o: TurnOpts): { summary?: string; recent: Message[] } {
  const conv = o.db.conversation(o.conversationId)!;
  return { summary: conv.summary || undefined, recent: o.db.messages(o.conversationId, conv.summary_upto) };
}

/** Runs one bot reply for the conversation's latest user message. Streams events via send; saves and returns the reply. */
export async function runTurn(o: TurnOpts): Promise<{ message: Message | null; error?: string; over?: boolean }> {
  if (!o.scheduled) return turn(o);
  const budget: Budget = o.budget ?? { calls: 0, stop: new AbortController() };
  const over = (why: string) => {
    budget.over ??= `Stopped: this run ${why}. Nothing it had finished is undone.`;
    budget.stop.abort();
  };
  const timer = o.budget ? undefined : setTimeout(() => over(`took longer than ${UNATTENDED.minutes} minutes`), UNATTENDED.minutes * 60_000);
  if (!o.budget) o = { ...o, budget, signal: o.signal ? AbortSignal.any([o.signal, budget.stop.signal]) : budget.stop.signal };
  unattended.add(o.conversationId);
  try {
    const r = await turn({ ...o, onCall: () => void (++budget.calls > UNATTENDED.calls && over(`used its tools more than ${UNATTENDED.calls} times`)) });
    return budget.over ? { ...r, error: budget.over, over: true } : r;
  } finally {
    clearTimeout(timer);
    unattended.delete(o.conversationId);
  }
}

async function turn(o: TurnOpts): Promise<{ message: Message | null; error?: string }> {
  const { bot } = o;
  o.trace?.mark("turn.start", { bot: bot.id });
  const job: Job = { asked: "", calls: [], signal: o.signal };
  const here = jobs.get(o.conversationId) ?? new Set<Job>();
  jobs.set(o.conversationId, here.add(job));
  try {
    return await reply(o, job);
  } finally {
    here.delete(job);
    if (!here.size) jobs.delete(o.conversationId);
  }
}

async function reply(o: TurnOpts, job: Job): Promise<{ message: Message | null; error?: string }> {
  const { db, bot } = o;
  const mark = (name: string, extra?: Record<string, unknown>) => o.trace?.mark(name, { bot: bot.id, ...extra });
  const allBots = db.bots();
  const skillBots = bot.is_master ? allBots.filter((b) => !b.is_master && b.enabled) : [];
  // Gork routes: a skill that a bot is built around (its only skill) is that bot's job, start to end, so Gork doesn't
  // get its tools. Phone is also always the phone bot's job when one exists.
  const own = (k: string) => TOOL_SKILLS[k](bot) && !skillBots.some((b) => TOOL_SKILLS[k](b) && (canDo(b).length === 1 || k === "phone"));
  const [searchKey, photos, food, driveReady] = await Promise.all([
    webSecrets.get().then(Boolean),
    own("photos") ? immich().then((i) => (i ? namedPeople().then((list) => list.map((p) => p.name).slice(0, 100)) : null)) : Promise.resolve(null),
    own("swiggy") ? swiggyTools() : Promise.resolve([]),
    own("files") ? hasDrive() : Promise.resolve(false),
  ]);
  // Server health is the machines bot's job when there is one: with both, Gork checked and also handed off.
  const utility = own("machines") || !skillBots.some((b) => TOOL_SKILLS.machines(b) && canDo(b).length === 1) ? UTILITY_TOOLS : UTILITY_TOOLS.filter((t) => t !== healthTool);
  const incognito = !!db.conversation(o.conversationId)?.incognito;
  const tools = [...webTools(searchKey), ...(incognito ? [] : memoryTools), ...(manyMemories(db) ? [recallTool] : []), ...(own("tools") ? utility : []), ...(bot.is_master ? [backupsTool, botsTool, settingsTool, chatsTool, searchChatsTool] : []), ...(photos ? [photosTool(photos)] : []), ...(driveReady ? [driveTool] : []), ...(own("google") ? gdriveTools(db) : []), ...(skillBots.length ? [delegateTool(skillBots)] : []), ...(own("machines") ? [shellTool] : []), ...(own("email") ? mailTools(db) : []), ...(own("calendar") ? calendarTools(db) : []), ...(own("browser") ? browserTools : []), ...(own("browser") && hasPayments(bot) ? [payTool] : []), ...phoneTools(own("phone"), own("browser")), ...food, ...taskTools(bot, allBots.filter((b) => b.enabled))];
  // A checklist for bots that do long jobs themselves: with browser, mail, calendar or phone tools.
  // …and a way to ask them to choose, for decisions that cost money or can't be undone.
  const longJobs = tools.some((t) => /^(browser|email|calendar|swiggy|instamart|dineout)_|^phone_(?!otp|spending)/.test(t.function.name));
  if (longJobs) tools.push(planTool, ...(o.scheduled ? [] : [askTool]));
  if (o.scheduled) tools.push(notifyTool); // no ask_user: no one is there to answer a scheduled run

  let text = ""; // everything shown to the user so far
  let error: string | undefined;
  const delegations: Delegation[] = [];
  const records: ToolRecord[] = [];
  const cards: TaskCard[] = [];
  const shellCards: ShellCard[] = [];
  const files: FileRef[] = []; // photos found this turn, shown under the reply
  const steps: Step[] = [];
  const acted = () => delegations.length + records.length > 0;
  let stopped = false;
  let plan: PlanStep[] | undefined; // the latest checklist this turn
  // Every step (ours and those forwarded from a helper bot) is kept for the saved reply.
  const out = o.send;
  const send = (e: any) => {
    if (e.step) {
      const i = steps.findIndex((x) => x.id === e.step.id);
      i < 0 ? steps.push(e.step) : (steps[i] = e.step);
    }
    if (e.plan) plan = e.plan; // ours, or a helper's (forwarded below)
    out(e);
  };
  o = { ...o, send };
  const onAbort = () => approvals.cancel(o.conversationId); // a pending OK becomes a no
  o.signal?.addEventListener("abort", onAbort);
  let seeing = false; // the model takes pictures
  let recent: Message[] = [];
  const webCache: WebCache = new Map(); // pages read this turn

  /** Keeps what a finished call leaves with the saved reply: its record, hand-off, card, task and files. */
  const record = (call: ToolCall, r: Out, at: number) => {
    if (r.delegation) delegations.push(r.delegation);
    if (r.saved !== false) records.push({ id: call.id, name: call.name, arguments: call.arguments, result: r.saved ?? r.result });
    if (r.card) shellCards.push({ ...r.card, at });
    if (r.task) cards.push(r.task);
    for (const f of r.files ?? []) if (files.length < 30 && !files.some((x) => x.url === f.url)) files.push(f);
  };
  /** Runs one tool call. Never throws: a failure comes back as an "Error: …" result. */
  const exec = async (call: ToolCall, at: number): Promise<Out> => {
    o.onCall?.();
    if (o.signal?.aborted) return { result: "Stopped.", saved: false };
    send({ step: { id: call.id, label: stepLabel(call, allBots).label, status: "running" } });
    mark("tool.start", { tool: call.name });
    const did: Job["calls"][number] = { call };
    job.calls.push(did);
    const card = (c: ShellCard) => o.send({ shell: { ...c, at } });
    // Auto mode as it is now, not when the reply started: turning it on mid-reply applies to the next command.
    const now = { ...bot, auto_mode: db.bot(bot.id)?.auto_mode ?? bot.auto_mode };
    let r: Out;
    try {
      r = await runCall(call, now, card);
    } catch (e) {
      r = { result: `Error: ${(e as Error).message}` };
    }
    did.result = r.result;
    mark("tool.end", { tool: call.name, chars: r.result.length });
    send({ step: { id: call.id, ...stepLabel(call, allBots, r.result), status: /^Error/.test(r.result) ? "error" : "done" } });
    return r;
  };
  const runCall = async (call: ToolCall, now: Bot, card: (c: ShellCard) => void): Promise<Out> => {
    if (call.name === "delegate") {
      const d = await delegate(o, call, skillBots, delegations, recent);
      // Photos the helper found show under Gork's reply too, not only in the helper's chat.
      return { result: d.result, saved: false, delegation: d.delegation, files: d.files };
    }
    if (call.name === "shell" && own("machines")) return runShellTool(now, call, o.conversationId, card, o.signal);
    if (MAIL_TOOL_NAMES.has(call.name) && own("email")) return runMailTool(db, now, call, o.conversationId, card);
    if (CALENDAR_TOOL_NAMES.has(call.name) && own("calendar")) return runCalendarTool(db, now, call, o.conversationId, card);
    if (BROWSER_TOOL_NAMES.has(call.name) && own("browser")) {
      const r = await runBrowserTool(now, call, o.conversationId, card, (b) => o.send({ browser: b }), o.signal, db);
      // The saved reply keeps only what was done, not the page.
      return { ...r, saved: brief(r.result), images: r.image && seeing ? [r.image] : undefined };
    }
    if (PHONE_TOOL_NAMES.has(call.name) && phoneTools(own("phone"), own("browser")).some((t) => t.function.name === call.name)) {
      const r: Out = await runPhoneTool(now, call, o.conversationId, card);
      // A photo copied from the phone: a model that takes pictures sees it.
      const link = call.name === "phone_file_get" && seeing ? r.result.match(/\/api\/files\/[^\s)\]]+/)?.[0] : undefined;
      const at = link && isPicture(decodeURIComponent(link)) ? fileAt(link) : null;
      const pic = at ? await pictureForModel(at.path) : null;
      return pic ? { ...r, images: [pic] } : r;
    }
    if (call.name === "photos" && photos) {
      const r: Out = await runPhotosTool(call);
      let look = false;
      try { look = !!JSON.parse(call.arguments || "{}").look; } catch {}
      if (!look || !seeing) return r;
      const pics = await Promise.all((r.files ?? []).slice(0, 4).map((f) => photoForModel(f.url.split("/").pop()!)));
      return { ...r, images: pics.filter((x): x is string => !!x) };
    }
    if (isSwiggyTool(call.name) && food.some((t) => t.function.name === call.name)) return runSwiggyTool(now, call, o.conversationId, card, !!o.scheduled, o.signal);
    if (FILE_TOOL_NAMES.has(call.name) && own("tools")) return runFileTool(call);
    if (EVERYDAY_TOOL_NAMES.has(call.name) && own("tools")) return { result: await runEverydayTool(call) };
    if (call.name === "phone_spending" && own("tools")) return { result: (await runPhoneTool(now, call, o.conversationId, card)).result };
    if (call.name === "drive" && own("files")) return runDriveTool(now, call, o.conversationId, card);
    if (isGdriveTool(call.name) && own("google")) {
      const r: Out = await runGdriveTool(db, now, call, o.conversationId, card);
      return call.name === "gdrive_read" || call.name === "gdrive_sheet_read" ? short(r.result) : r; // a whole document or sheet: the saved reply keeps a short version
    }
    if (call.name === "backups" && bot.is_master) return { result: await runBackups() };
    if (call.name === "manage_bots" && bot.is_master) return runBotsTool(db, bot, call, o.conversationId, card);
    if (call.name === "app_settings" && bot.is_master) return runSettingsTool(db, call, { bot, conversationId: o.conversationId, card });
    if (call.name === "manage_chats" && bot.is_master) return runChatsTool(db, call, { bot, conversationId: o.conversationId, card });
    if (call.name === "server_health" && tools.includes(healthTool)) return short(await runHealth());
    if (WEB_TOOL_NAMES.has(call.name)) return short(await runWebTool(call, { browser: own("browser"), cache: webCache })); // page text is big: the saved reply keeps a short version
    if (MEMORY_TOOL_NAMES.has(call.name)) return { result: runMemoryTool(db, call) };
    if (call.name === "search_chats") return { result: runSearchChats(db, call) };
    if (TASK_TOOL_NAMES.has(call.name)) {
      const r = runTaskTool(db, bot, call, o.conversationId);
      if (r.card) o.send({ task: r.card });
      return { result: r.result, task: r.card };
    }
    if (call.name === "notify" && o.scheduled) return { result: runNotify(now, call, o.conversationId) };
    if (call.name === "ask_user" && longJobs && !o.scheduled) return runAskUser(now, call, o.conversationId, card);
    if (call.name === "update_plan" && longJobs) {
      const r = readPlan(call);
      if (typeof r === "string") return { result: r };
      o.send({ plan: r });
      return { result: `Plan updated: ${r.filter((s) => s.status === "done").length} of ${r.length} done.` };
    }
    return { result: `Error: unknown tool ${call.name}` };
  };
  try {
    const chosen = modelFor(db, bot, incognito);
    const { engine, id: model } = o.engine ? { engine: o.engine, id: chosen } : engineFor(chosen);
    seeing = await agentVision(db, engine, model);
    mark("cfg", { engine: engine.id, model });
    const s = stored(o);
    recent = s.recent;
    // The time goes with the message it answers, once: saved, so a chat told again to a new session has it too.
    const asked = recent.findLast((m) => m.role === "user");
    job.asked = asked?.content ?? "";
    if (asked && !asked.context) db.setContext(asked.id, (asked.context = now()));
    const tagged = taggedBots(asked?.content ?? "", skillBots);
    // A model that takes pictures sees attached ones, and can look at the browser tab.
    if (seeing && own("browser")) tools.push(lookTool);
    const pictures = new Map<string, string>();
    if (seeing)
      for (const f of asked?.files ?? []) {
        const at = isPicture(f.name) ? fileAt(f.url) : null;
        const url = at && (await pictureForModel(at.path));
        if (url) pictures.set(f.url, url);
      }
    const extra = [bot.is_master ? undefined : ROLE_GUIDE, memoryGuide(db, o.conversationId), incognito ? "This is an incognito chat: it is erased when the user closes it, so nothing from it is saved. remember, forget and update_memory are off here." : undefined, WEB_GUIDE(searchKey), own("phone") ? PHONE_GUIDE : undefined, seeing || own("phone") ? pictureGuide(seeing) : undefined, seeing && own("browser") ? LOOK_GUIDE : undefined, longJobs ? ASK_GUIDE : undefined, own("browser") && hasPayments(bot) ? paymentGuide(db) : undefined, own("email") || own("phone") ? TRACKING_GUIDE : undefined, food.length ? SWIGGY_GUIDE : undefined, own("swiggy") ? await swiggyProblem() : undefined, own("google") ? gdriveGuide(db) : undefined].filter((x): x is string => !!x);
    const system = systemPrompt(bot, { guide: skillBots.length ? DELEGATE_GUIDE : undefined, mail: own("email") ? mailGuide(db) : undefined, calendar: own("calendar") ? calendarGuide(db) : undefined, extra, own });
    mark("history", { systemChars: system.length, messages: recent.length });
    const direct = directTag(asked?.content ?? "", skillBots);
    if (direct && (recent.length <= 1 || recent.some((m) => (m.delegations ?? []).some((d) => d.bot === direct.id)))) {
      // Explicit leading @Skill: hand off straight away, no model call; the skill's answer is the reply.
      const call: ToolCall = { id: "direct_0", name: "delegate", arguments: JSON.stringify({ bot: direct.id, needs: [] }) };
      const r = await exec(call, 0);
      record(call, r, 0);
      if (!/^Error/.test(r.result)) text = r.result;
    }
    if (!text && !o.signal?.aborted) {
      const others = [...(jobs.get(o.conversationId) ?? [])].filter((j) => j !== job);
      // A reply that runs beside another one in this chat gets a session of its own, used once.
      const side = others.length > 0;
      const key = side ? `${chatKey(o.conversationId)}-${crypto.randomUUID().slice(0, 8)}` : chatKey(o.conversationId);
      const saved = side ? null : db.agentSession(o.conversationId);
      const before = asked ? recent.slice(0, recent.indexOf(asked)) : recent;
      const prompt = [asked?.context, tagged.length ? taggedGuide(tagged) : undefined, ...others.map(jobGuide), asked ? userText(asked, pictures) : ""].filter(Boolean).join("\n\n");
      const images = (asked?.files ?? []).flatMap((f) => (pictures.has(f.url) ? [pictures.get(f.url)!] : []));
      const say = (piece: string) => {
        text += piece;
        o.send({ delta: piece });
      };
      let handed = false, gap = false; // a hand-off's answer is the reply; more text after it needs a new paragraph
      let n = 0;
      const going = new Set<{ call: ToolCall; done: Promise<Out> }>(); // calls not finished yet, oldest first
      const box: Toolbox = {
        tools,
        call: async (name, args) => {
          const call: ToolCall = { id: `${key}_${Date.now().toString(36)}_${++n}`, name, arguments: args };
          const at = text.length;
          const wait = [...going].filter((g) => mustWait(call, g.call)).map((g) => g.done);
          const job = { call, done: Promise.allSettled(wait).then(() => exec(call, at)) };
          going.add(job);
          handed = false;
          const r = await job.done.finally(() => going.delete(job));
          record(call, r, at);
          if (name === "delegate" && r.delegation && !r.delegation.part && !r.result.startsWith("Error") && delegations.length === 1 && !records.length && !going.size) {
            // The one bot the whole message went to has answered: that's the reply, as it wrote it.
            say(`${text.trim() ? "\n\n" : ""}${r.result}`);
            handed = gap = true;
            return { text: `${capResult(name, r.result)}\n\n(The user has been shown this as your reply. Unless something they asked for is still to do, end now and write nothing.)` };
          }
          return { text: capResult(name, r.result), images: seeing ? r.images?.slice(0, 4) : undefined, error: /^Error/.test(r.result) };
        },
      };
      const askNative = async (a: PermissionAsk) => {
        const card: ShellCard = { id: `native_${crypto.randomUUID().slice(0, 8)}`, command: a.detail || a.tool, reason: a.tool, status: "pending" };
        const at = text.length;
        const { approval, answer } = approvals.request({ bot_id: bot.id, bot_name: bot.name, command: card.command, reason: card.reason, conversation_id: o.conversationId });
        o.send({ shell: { ...card, approval: approval.id, at } });
        const ok = await answer;
        const done: ShellCard = { ...card, status: ok ? "done" : "denied", at };
        o.send({ shell: done });
        shellCards.push(done);
        return ok;
      };
      const r = await runAgent({
        engine, model, key, system, prompt, seed: seedText(s.summary, before), images, box,
        native: !!bot.native_tools, auto: !!(db.bot(bot.id)?.auto_mode ?? bot.auto_mode), scheduled: !!o.scheduled,
        resume: saved && saved.engine === engine.id ? saved.id : undefined, ask: askNative,
        onText: (piece) => {
          if (handed) return; // a hand-off's answer isn't reworded
          if (gap) (gap = false), say("\n\n");
          say(piece);
        },
        onStep: (step) => o.send({ step }),
        onPlan: (plan) => o.send({ plan }),
        signal: o.signal ?? new AbortController().signal, mark,
      });
      if (side) void eraseSession(key, r.resume ? { engine: engine.id, id: r.resume } : null);
      else if (r.resume && !(asked && asked.id <= (db.conversation(o.conversationId)?.summary_upto ?? 0))) // not when a fresh start came meanwhile
        db.setAgentSession(o.conversationId, { engine: engine.id, id: r.resume });
      if (r.stopped || o.signal?.aborted) stopped = true;
      else if (r.error) {
        error = r.error;
        o.send({ error });
      } else if (hasRawToolMarkup(text)) {
        if (!side) db.setAgentSession(o.conversationId, null);
        void eraseSession(key, r.resume ? { engine: engine.id, id: r.resume } : null);
        text = "";
        o.send({ rewind: "" });
        error = `${engine.name} returned raw tool-call text instead of running tools. Try again.`;
        o.send({ error });
      } else if (!text.trim() && !acted()) o.send({ error: (error = `${engine.name} sent nothing back. Try again.`) });
    }
  } catch (e) {
    if (o.signal?.aborted) stopped = true;
    else {
      error = (e as Error).message;
      o.send({ error });
    }
  } finally {
    o.signal?.removeEventListener("abort", onAbort);
  }
  if (o.signal?.aborted) stopped = true;
  // Keep whatever arrived, even after an error or a stop.
  const lead = text.length - text.trimStart().length;
  text = text.trim();
  for (const c of shellCards) c.at = Math.max(0, Math.min(text.length, (c.at ?? text.length) - lead));
  if (!text && !acted() && !stopped) return { message: null, error };
  const message = db.addMessage(o.conversationId, "assistant", text, { delegations, calls: records, tasks: cards, shell: shellCards, steps, stopped, ...(files.length ? { files } : {}), ...(plan ? { plan } : {}) });
  mark("turn.end", { tools: records.map((r) => r.name), delegated: delegations.map((d) => d.bot) });
  o.send({ done: message });
  return { message, error };
}

/** True when the model emitted wire-level tool-call markup as plain text (outside code blocks) instead of running tools. */
export function hasRawToolMarkup(text: string): boolean {
  const plain = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  return /<[|｜]DSML[|｜]\s*(?:function_calls|invoke|parameter)\b|<[|｜]tool[_▁]calls?(?:_section)?[_▁]begin[|｜]>|<[|｜]tool_call[|｜]>|<tool_call>\s*(?:\{|<function=)/i.test(plain);
}

/** The bot named first as "@Name" in the message, as a list of one (or none): the longest name when two fit. Later tags are just text. */
export function taggedBots(message: string, bots: Bot[]): Bot[] {
  const at = (b: Bot) => message.search(new RegExp(`(^|\\s)@${b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu"));
  return bots.filter((b) => at(b) >= 0).sort((a, b) => at(a) - at(b) || b.name.length - a.name.length).slice(0, 1);
}

/** An unambiguous leading "@Name" tag (no other skill tagged later in the message): safe to delegate directly without a router LLM call. */
function directTag(message: string, bots: Bot[]): Bot | null {
  const trimmed = message.trimStart();
  if (!trimmed.startsWith("@")) return null;
  const first = taggedBots(trimmed, bots)[0];
  if (!first) return null;
  const lead = new RegExp(`^@${first.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu");
  if (!lead.test(trimmed)) return null;
  const rest = trimmed.replace(lead, "");
  return taggedBots(rest, bots).length ? null : first;
}

const taggedGuide = (bots: Bot[]) =>
  `The user tagged ${bots[0].name}: delegate to it. Don't do its part yourself, and don't answer before it has.`;

async function delegate(o: TurnOpts, call: ToolCall, bots: Bot[], thisTurn: Delegation[] = [], recentMsgs?: Message[]): Promise<{ result: string; delegation?: Delegation; files?: FileRef[] }> {
  let args: { bot?: unknown; needs?: unknown };
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const want = String(args.bot ?? "").toLowerCase();
  const target = bots.find((b) => b.id === want || b.name.toLowerCase() === want);
  if (!target) return { result: `Error: no bot "${args.bot}". Use one of: ${bots.map((b) => b.id).join(", ")}` };
  // The bot gets the user's own message, word for word (and its files): Gork only picks who handles it.
  const recent = recentMsgs ?? o.db.messagePage(o.conversationId, 40);
  const asked = recent.findLast((m) => m.role === "user");
  const given = typeof (args as any).part === "string" ? (args as any).part.trim().slice(0, 4000) : "";
  // A "part" that is most of the message is the whole message: the bot gets it as written, and its answer is the reply
  // (no extra model call for Gork to reword it).
  // A short follow-up that leans on the chat ("around 30th oct") is never a part: the bot gets it as written plus the
  // context, so Gork can't rewrite the job or add conditions, and the bot's answer (or question) reaches the user as is.
  const followUp = typeof (args as any).context === "string" && (args as any).context.trim() && (asked?.content.match(/[\p{L}\p{N}]+/gu) ?? []).length <= 8;
  // (Words the user did write are a real part: "check its logs and mail me" goes to two bots.)
  const part = given && (!followUp || mostOf(asked?.content ?? "", given)) && !mostOf(given, asked?.content ?? "") ? given : "";
  const task = part || (asked?.content.trim() ?? "");
  if (!task && !asked?.files?.length) return { result: "Error: there's no user message to hand over" };
  // Don't hand work to a bot that lacks the tools for it.
  const needs = Array.isArray((args as any).needs) ? ((args as any).needs as unknown[]).map(String).filter((k) => k in TOOL_SKILLS) : [];
  const missing = needs.filter((k) => !TOOL_SKILLS[k](target));
  if (missing.length)
    return { result: `Error: ${target.name} can't do this: it doesn't have the ${missing.join(" and ")} tool${missing.length > 1 ? "s" : ""}. ${bots.some((b) => missing.every((k) => TOOL_SKILLS[k](b))) ? "Delegate it to a listed bot that has it." : `Do it yourself, and mention to the user they can turn on ${missing.join(" and ")} for ${target.name} in its settings if they want it to handle these.`}` };

  // A follow-up ("the 877 one") only makes sense to the bot that asked: continue its chat from this conversation, if any.
  // This turn's own hand-offs count too (they're saved at its end), so a retry after a failed one goes back to the same chat.
  const earlier = [...recent.flatMap((m) => m.delegations ?? []), ...thisTurn].findLast((x) => x.bot === target.id);
  const convo = (earlier && o.db.conversation(earlier.conversation_id)) || o.db.createConversation(target.id, task.slice(0, 60), !!o.db.conversation(o.conversationId)?.incognito, o.conversationId);
  // What a follow-up like "give its logs" refers to, when Gork answered the earlier turns itself and the bot never saw them.
  const context = typeof (args as any).context === "string" ? (args as any).context.trim().slice(0, 1000) : "";
  const ask = context ? `${task}\n\n(Context from the chat with Gork: ${context})` : task;
  // A retry of a request that got no answer is already there as the bot's last message: don't ask twice.
  const prev = o.db.messagePage(convo.id, 1)[0];
  if (!(prev?.role === "user" && prev.content === ask)) o.db.addMessage(convo.id, "user", ask, { files: asked?.files });
  const d: Delegation = { id: call.id, bot: target.id, task, conversation_id: convo.id, result: "", ...(part ? { part: true } : {}) };
  o.send({ delegate: { ...d, status: "working" } });

  const sub = await runTurn({
    ...o,
    bot: target,
    conversationId: convo.id,
    send: (e: any) => {
      if (e.delta) o.send({ delegateDelta: { id: d.id, delta: e.delta } });
      // Its browser shows in Gork's chat too: the page is the helper's, the screenshot is fetched by its conversation id.
      if (e.browser) o.send({ browser: e.browser });
      // The helper's steps go out tagged with the handoff, for its own chat's live view; Gork's chat shows only the handoff card.
      if (e.step) o.send({ step: { ...e.step, id: `${d.id}/${e.step.id}`, label: `${target.name}: ${e.step.label}` } });
      if (e.plan) o.send({ plan: e.plan });
    },
  });
  // Half an answer isn't one: say that it broke off, with what there is.
  d.result = sub.error && sub.message?.content ? `Error: ${sub.error} It had got this far:\n\n${sub.message.content}` : sub.message?.content || `Error: ${sub.error ?? "no answer"}`;
  o.send({ delegate: { ...d, status: sub.message && !sub.error ? "done" : "error" } });
  return { result: d.result, delegation: d, files: sub.message?.files };
}

const hasShell = (bot: Bot) => !!bot.is_master || bot.skills.includes("machines");

/** Plain-words label for a tool call, shown live in the chat. With `result`, the finished wording and a short detail. */
/** A browser result without its page snapshot. */
const brief = (r: string) => r.split("\n\nURL: ")[0];

export function stepLabel(call: ToolCall, bots: Bot[], result?: string): { label: string; detail?: string } {
  let a: Record<string, any> = {};
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {}
  const short = (v: unknown, n = 60) => {
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };
  const people = (v: unknown) => short((Array.isArray(v) ? v : [v]).filter(Boolean).join(", "), 50);
  const err = result && /^Error/.test(result) ? short(result.replace(/^Error:\s*/, ""), 90) : undefined;
  const denied = result && /did not approve/.test(result) ? "You said no" : undefined;
  const r = (label: string, detail?: string) => ({ label, detail: err ?? denied ?? detail });
  if (call.name.startsWith("swiggy_")) {
    const what: Record<string, string> = { search_menu: "Searching Swiggy", search_restaurants: "Finding restaurants on Swiggy", update_food_cart: "Filling the Swiggy cart", get_food_cart: "Checking the Swiggy cart", place_food_order: "Placing the Swiggy order", get_food_orders: "Looking at past Swiggy orders", track_food_order: "Tracking the Swiggy order" };
    const n = call.name.slice(7);
    return r(what[n] ?? `Swiggy: ${n.replace(/_/g, " ")}`, a.query ? short(a.query, 40) : undefined);
  }
  if (call.name.startsWith("instamart_")) {
    const what: Record<string, string> = { search_products: "Searching Instamart", your_go_to_items: "Looking at your usual Instamart items", update_cart: "Filling the Instamart cart", get_cart: "Checking the Instamart cart", checkout: "Placing the Instamart order", get_orders: "Looking at past Instamart orders", track_order: "Tracking the Instamart order" };
    const n = call.name.slice(10);
    return r(what[n] ?? `Instamart: ${n.replace(/_/g, " ")}`, a.query ? short(a.query, 40) : undefined);
  }
  if (call.name.startsWith("dineout_")) {
    const what: Record<string, string> = { search_restaurants_dineout: "Finding restaurants on Dineout", get_restaurant_details: "Looking at the restaurant", get_available_slots: "Checking free tables", create_cart: "Holding the deal", book_table: "Booking the table", get_booking_status: "Checking the booking" };
    const n = call.name.slice(8);
    return r(what[n] ?? `Dineout: ${n.replace(/_/g, " ")}`, a.query ? short(a.query, 40) : undefined);
  }
  switch (call.name) {
    case "photos":
      return r(`${result ? "Looked through" : "Looking through"} your photos${a.people?.length ? ` of ${people(a.people)}` : ""}${a.query ? ` for “${short(a.query, 40)}”` : ""}`);
    case "delegate": {
      const b = bots.find((x) => x.id === String(a.bot ?? "").toLowerCase());
      return r(`${result ? "Used" : "Using"} ${b?.name ?? a.bot ?? "a helper"}`);
    }
    case "shell":
      return r(a.reason ? short(a.reason) : "Running a command", short(a.command, 80));
    case "email_search": {
      const where = a.account ?? "all inboxes";
      const what = a.query ? ` for “${short(a.query, 40)}”` : a.unread_only ? " for unread mail" : a.from ? ` for mail from ${short(a.from, 40)}` : "";
      const n = result?.split("\n").filter((l) => l.startsWith("[")).length;
      return r(`${result ? "Searched" : "Searching"} ${where}${what}`, n === undefined ? undefined : `${n} message${n === 1 ? "" : "s"}`);
    }
    case "email_read": {
      const subject = result?.match(/^Subject: (.*)$/m)?.[1];
      const from = result?.match(/^From: (.*)$/m)?.[1];
      return subject !== undefined ? r(`Read “${short(subject || "(no subject)", 50)}”`, from && short(from, 60)) : r("Reading a message");
    }
    case "email_draft":
      return r(`${result ? "Drafted" : "Drafting"} email to ${people(a.to)}`);
    case "email_send":
      return r(`${denied ? "Didn't send" : result ? "Sent" : "Sending"} email to ${people(a.to)}`);
    case "email_update": {
      const n = Array.isArray(a.uids) ? a.uids.length : 0;
      const verb = ({ read: "Marking as read", unread: "Marking as unread", archive: "Archiving", trash: "Moving to Trash", move: `Moving to ${short(a.to ?? "a folder", 30)}` } as Record<string, string>)[a.action] ?? "Updating";
      return r(`${verb}: ${n} message${n === 1 ? "" : "s"}`);
    }
    case "email_thread": {
      const n = result?.match(/^(\d+) messages?, oldest first/m)?.[1];
      return r(`${result ? "Read" : "Reading"} the whole thread`, n ? `${n} message${n === "1" ? "" : "s"}` : undefined);
    }
    case "email_attachment":
      return r(`${result ? "Saved" : "Saving"} ${a.name ? `“${short(a.name, 40)}”` : "an attachment"}`);
    case "email_forward":
      return r(`${denied ? "Didn't forward" : result ? "Forwarded" : "Forwarding"} email to ${people(a.to)}`);
    case "email_mailboxes":
      return r(`${result ? "Listed" : "Listing"} folders`);
    case "phone_messages":
      return r(`${result ? "Read" : "Reading"} texts${a.from ? ` from ${short(a.from, 40)}` : ""}${a.query ? ` about “${short(a.query, 40)}”` : ""}`);
    case "phone_notifications":
      return r(`${result ? "Checked" : "Checking"} phone notifications${a.app ? ` from ${short(a.app, 30)}` : ""}`);
    case "phone_contacts":
      return r(`${result ? "Looked up" : "Looking up"} ${short(a.query, 40)} in contacts`);
    case "phone_calendar":
      return r(`${result ? "Checked" : "Checking"} the phone's calendars`);
    case "phone_send_sms":
      return r(`${denied ? "Didn't text" : result ? "Texted" : "Texting"} ${short(a.to, 40)}`);
    case "phone_otp":
      return r(result ? "Got the code from your phone" : "Waiting for a code on your phone");
    case "phone_files":
      return r(`${result ? "Looked through" : "Looking through"} ${a.kind && a.kind !== "any" ? `${a.kind}s` : "files"} on your phone${a.query || a.contains ? ` for “${short(a.contains || a.query, 40)}”` : ""}`);
    case "phone_file_get":
      return r(`${result ? "Copied" : "Copying"} a file from your phone`);
    case "calendar_events": {
      const n = result?.split("\n").filter((l) => l.startsWith("[")).length;
      return r(`${result ? "Checked" : "Checking"} your calendar${a.query ? ` for “${short(a.query, 40)}”` : ""}`, n === undefined ? undefined : `${n} event${n === 1 ? "" : "s"}`);
    }
    case "calendar_busy":
      return r(`${result ? "Found" : "Finding"} free time`);
    case "calendar_free_slots": {
      const n = result && !err ? result.split("\n").filter((l) => l.includes(" → ")).length : undefined;
      return r(`${result ? "Found" : "Finding"} free ${a.duration_min ? `${a.duration_min}-minute ` : ""}slots`, n === undefined ? undefined : `${n} slot${n === 1 ? "" : "s"}`);
    }
    case "calendar_respond":
      return r(`${denied ? "Didn't answer" : result ? "Answered" : "Answering"} an invitation`, a.response ? ({ accepted: "Yes", declined: "No", tentative: "Maybe" } as Record<string, string>)[a.response] : undefined);
    case "calendar_create":
      return r(`${denied ? "Didn't add" : result ? "Added" : "Adding"} “${short(a.title ?? "event", 50)}”`, a.start ? short(a.start, 20) : undefined);
    case "calendar_update":
      return r(`${result ? "Changed" : "Changing"} an event${a.title ? ` (“${short(a.title, 40)}”)` : ""}`);
    case "calendar_delete":
      return r(`${denied ? "Didn't delete" : result ? "Deleted" : "Deleting"} an event`);
    case "web_search": {
      const n = result && !err ? (result.match(/^\d+\. /gm) ?? []).length : undefined;
      return r(`${result ? "Searched" : "Searching"} the web for “${short(a.query, 50)}”`, n === undefined ? undefined : `${n} result${n === 1 ? "" : "s"}`);
    }
    case "web_fetch": {
      let host = String(a.url ?? "");
      try { host = new URL(/^https?:/.test(host) ? host : `https://${host}`).hostname.replace(/^www\./, ""); } catch {}
      return r(`${result ? "Read" : "Reading"} ${short(host, 50)}`);
    }
    case "remember":
      return r(`${result ? "Remembered" : "Remembering"}: ${short(a.fact, 60)}`);
    case "forget":
      return r(`Forgot fact #${a.id}`);
    case "update_memory":
      return r(`${result ? "Updated" : "Updating"} fact #${a.id}`, short(a.fact, 60));
    case "recall":
      return r(`${result ? "Recalled" : "Recalling"} what you've told me`, short(a.query, 50));
    case "search_chats": {
      const n = result && !err ? (result.match(/^\d+\. /gm) ?? []).length : undefined;
      return r(`${result ? "Searched" : "Searching"} past chats`, n === undefined ? short(a.query, 50) : `${n} match${n === 1 ? "" : "es"} for “${short(a.query, 40)}”`);
    }
    case "browser_open":
      return r(`${result ? "Opened" : "Opening"} ${short(String(a.url ?? "").replace(/^https?:\/\//, ""), 50)}`);
    case "browser_read":
      return r("Reading the page");
    case "browser_click":
      return r(`${denied ? "Didn't click" : result ? "Clicked" : "Clicking"} “${short(a.element ?? "something", 50)}”`);
    case "browser_type":
      return r(`${result ? "Typed into" : "Typing into"} “${short(a.element ?? "a field", 50)}”`);
    case "browser_select":
      return r(`Picking ${short(people(a.values), 40)} in “${short(a.element ?? "a list", 40)}”`);
    case "browser_press":
      return r(`Pressing ${short(a.key, 20)}`);
    case "browser_back":
      return r("Going back");
    case "browser_find":
      return r(`${result ? "Looked for" : "Looking for"} ${a.text ? `“${short(a.text, 40)}”` : short(a.role ?? "something", 20)} on the page`, result?.match(/^\d+ match(es)?/)?.[0] ?? (result && /^Nothing/.test(result) ? "Not found" : undefined));
    case "browser_scroll":
      return r(a.ref ? `${result ? "Scrolled to" : "Scrolling to"} “${short(a.element ?? "an element", 40)}”` : `${result ? "Scrolled" : "Scrolling"} ${a.direction === "up" ? "up" : "down"}`);
    case "browser_wait":
      return r(`${result ? "Waited" : "Waiting"} for ${a.url ? "the page to change" : `“${short(a.text, 40)}”${a.gone ? " to go" : ""}`}`, result && /didn't happen/.test(result) ? "Timed out" : undefined);
    case "browser_tabs":
      return r(a.action === "switch" ? `${result ? "Switched" : "Switching"} to tab ${a.tab}` : a.action === "close" ? `${result ? "Closed" : "Closing"} tab ${a.tab}` : result ? "Listed the tabs" : "Listing the tabs");
    case "browser_upload":
      return r(`${denied ? "Didn't upload" : result ? "Uploaded" : "Uploading"} ${Array.isArray(a.files) ? a.files.length : 1} file${Array.isArray(a.files) && a.files.length !== 1 ? "s" : ""}`, a.element ? short(a.element, 40) : undefined);
    case "browser_look":
      return r(result ? "Looked at the page" : "Looking at the page");
    case "browser_pay":
      return r(`${denied ? "Didn't pay" : result ? "Paid" : "Paying"} ${short(a.amount ?? "", 20)} to ${short(a.merchant ?? "the site", 40)}`.replace("  ", " "), a.card);
    case "browser_ask_user":
      return r(result ? "You took over the browser" : "Waiting for you in the browser", short(a.reason, 80));
    case "schedule_task":
      return r(`${a.action === "watch" ? "Setting a watch on" : "Scheduling"} “${short(a.title ?? "a task", 50)}”`);
    case "update_task":
      return r(`${result ? "Changed" : "Changing"} task #${a.id}`);
    case "pause_task":
      return r(`${result ? "Paused" : "Pausing"} task #${a.id}`);
    case "resume_task":
      return r(`${result ? "Resumed" : "Resuming"} task #${a.id}`);
    case "run_task_now":
      return r(`${result ? "Started" : "Starting"} task #${a.id} now`);
    case "stop_task":
      return r(`${result ? "Stopped" : "Stopping"} task #${a.id}`);
    case "task_history":
      return r(`${result ? "Checked" : "Checking"} how task #${a.id} has been going`);
    case "list_tasks":
      return r("Checking your tasks");
    case "cancel_task":
      return r("Cancelling a task");
    case "backups":
      return r(result ? "Checked the backups" : "Checking the backups");
    case "drive": {
      const p = short(a.path ?? a.to ?? a.name ?? "", 50);
      const done = !!result;
      const words: Record<string, [string, string]> = { search: ["Searched", "Searching"], list: ["Looked in", "Looking in"], get: ["Fetched", "Fetching"], save: ["Saved to", "Saving to"], share: ["Shared", "Sharing"], shares: ["Checked", "Checking"], unshare: ["Removed a link", "Removing a link"], move: ["Moved", "Moving"], delete: ["Deleted", "Deleting"] };
      const [d, ing] = words[a.action as string] ?? ["Used", "Using"];
      return r(`${done ? d : ing} ${a.action === "shares" ? "share links" : a.action === "search" ? `the file server${p ? ` for “${p}”` : ""}` : a.action === "unshare" ? "" : p || "files"}`.trim());
    }
    case "manage_bots":
      return r({ list: result ? "Looked at your skills" : "Looking at your skills", create: `${result ? "Drafted" : "Drafting"} ${short(a.name ?? "a skill", 30)}`, delete: result ? "Deleted skills" : "Deleting skills" }[a.action as string] ?? (result ? "Changed a bot" : "Changing a bot"));
    case "app_settings": {
      const words: Record<string, [string, string]> = { set: ["Changed the settings", "Changing the settings"], refresh_models: ["Read the model list again", "Reading the model list"], check_cli: ["Checked the agent CLIs", "Checking the agent CLIs"], install_cli: ["Installed an agent CLI", "Installing an agent CLI"], appearance: ["Changed the theme", "Changing the theme"], disconnect: ["Disconnected an account", "Disconnecting an account"], refresh_suggestions: ["Cleared the suggestions", "Clearing the suggestions"] };
      return r((words[a.action as string] ?? ["Looked at the settings", "Looking at the settings"])[result ? 0 : 1]);
    }
    case "manage_chats":
      return r(({ rename: ["Renamed a job", "Renaming a job"], stop: ["Stopped a job", "Stopping a job"], delete: ["Deleted jobs", "Deleting jobs"] }[a.action as string] ?? ["Looked at your jobs", "Looking at your jobs"])[result ? 0 : 1]);
    case "server_health":
      return r(result ? "Checked the server's health" : "Checking the server's health");
    case "phone_spending":
      return r(`${result ? "Added up" : "Adding up"} spending from your texts`);
    case "phone_places":
      return r(a.action === "save" ? `${result ? "Saved" : "Saving"} this spot as ${short(a.name, 30)}` : a.action === "forget" ? `${result ? "Forgot" : "Forgetting"} ${short(a.name, 30)}` : result ? "Looked at your places" : "Looking at your places");
    case "phone_location_reminder":
      return r(a.action === "add" ? (result ? (result.startsWith("Set") ? "Set a place reminder" : "Looked up the place") : "Setting a place reminder") : a.action === "cancel" ? "Cancelled a place reminder" : "Looked at place reminders",
        a.action === "add" ? short(`${a.text} · ${a.place}`, 60) : undefined);
    case "update_plan":
      return r(result ? "Updated the plan" : "Updating the plan", result?.match(/\d+ of \d+ done/)?.[0]);
    case "notify":
      return r(`${result ? "Notified" : "Notifying"} you${a.urgent ? " (urgent)" : ""}`, short(a.title, 60));
    case "ask_user":
      return r(result ? (result.startsWith("The user skipped") ? "You skipped a question" : "You answered") : "Waiting for your choice", result?.match(/^The user (?:picked|wrote): (.*)/)?.[1] ?? short(a.question, 60));
  }
  const gd = GDRIVE_LABELS[call.name];
  if (gd) return r(gd[result && !denied && !err ? 0 : 1], a.query || a.name ? short(a.query ?? a.name, 50) : undefined);
  const label = FILE_TOOL_LABELS[call.name] ?? EVERYDAY_TOOL_LABELS[call.name];
  if (label) return r(label(a, !!result));
  return r(call.name);
}
