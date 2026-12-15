import type { Bot, Db, Delegation, Message, Step, TaskCard, ToolRecord } from "./db";
import type { FileRef } from "./phone";
import { ModelError, type ChatFn, type ChatMessage, type ModelConfig, type Tool, type ToolCall } from "./llm";
import { immich, namedPeople, photosTool, runPhotosTool } from "./photos";
import { MEMORY_TOOL_NAMES, memoryGuide, memoryTools, runMemoryTool, runWebTool, WEB_GUIDE, WEB_TOOL_NAMES, webSecrets, webTools } from "./web";
import { BROWSER_GUIDE, BROWSER_TOOL_NAMES, browserTools, hasBrowser, payTool, runBrowserTool } from "./browser";
import { hasPayments, paymentGuide } from "./payments";
import { CALENDAR_TOOL_NAMES, calendarGuide, calendarTools, hasCalendar, runCalendarTool } from "./google";
import { hasEmail, MAIL_TOOL_NAMES, mailGuide, mailTools, runMailTool } from "./mail";
import { approvals, healthTool, runHealth, runShellTool, SHELL_GUIDE, shellTool, type ShellCard } from "./shell";
import { FILE_TOOL_LABELS, FILE_TOOL_NAMES, fileTools, runFileTool } from "./filetools";
import { backupsTool, runBackups } from "./backups";
import { botsTool, runBotsTool } from "./bots";
import { EVERYDAY_TOOL_LABELS, EVERYDAY_TOOL_NAMES, everydayTools, runEverydayTool } from "./everyday";
import { fileForModel, hasPhone, PHONE_GUIDE, PHONE_TOOL_NAMES, phoneTools, runPhoneTool, spendingTool } from "./phone";
import { runTaskTool, TASK_TOOL_NAMES, TASKS_GUIDE, taskTools } from "./tasks";
import type { Trace } from "./trace";

// Runaway guard only. Reaching it doesn't fail the turn: the bot is asked to wrap up and answer.
export const MAX_ROUNDS = 40;
const ROUND_RETRIES = 2; // re-runs of a round whose stream broke midway (connection-level retries live in streamChat)

const FINISH_GUIDE = `Keep going until the task is completely done. Don't stop halfway, don't ask the user to say "continue",
and only ask a question when you truly can't proceed without the answer.
Match the effort to the ask: a quick question gets the one or two checks that answer it, then the answer. Prefer one command that gets everything over several small ones.
Don't widen the scope: no extra hosts, services or follow-up checks the user didn't ask for. Mention anything worth a closer look in a line, and let them ask.`;
const WRAP_UP = "You've used a lot of steps. Stop using tools now and tell the user what you did and where things stand.";
const NUDGE = "Your last reply was empty. Please continue and finish the task.";

const DELEGATE_GUIDE = `You are the router. The user set up the bots listed in the delegate tool for their areas, and each bot owns its task from start to end.
When a request needs a skill (browser for websites, tickets and bookings; email; calendar; machines for commands; phone; photos; tools for converting files, PDFs, video, zips, QR codes, spreadsheets, downloads, maths, units, time zones, weather, spending and server health) and a listed bot has it, delegate to that bot right away: just pick the bot. The user's message goes to it exactly as they wrote it; don't look anything up or start the work first. When the message asks for several things that different bots (or you) handle, give each bot only its own part, and put the parts together in your reply. The bot hasn't seen this chat, so when the message refers back to it ("give its logs", "the second one"), say what it refers to in context.
When several bots have the skill, pick the one whose description fits best.
Do it yourself only when no listed bot has the skill, or the request needs no skill (answering, web search, reminders).
Those are the only bots there are: never delegate to one that isn't listed, and don't create or suggest new bots unless the user asks.
When the user asks to change the bots themselves (add, remove, rename, recolour, change skills), use manage_bots, not delegate.
When the whole message went to one bot, its answer goes to the user as your reply.`;

// Every bot but Gork: the description is the job; skills are the means, not a wider remit.
const ROLE_GUIDE = `Stay strictly within your role as the description above sets it. Your tools serve that role; they don't widen it.
When asked what you do, describe your role in a sentence or two, without listing tools or other areas.
If a request is clearly outside your role, don't do it: say in one line that it isn't your area and that Gork can hand it to the right bot.`;

// Package tracking is "find only": what the user's mail and texts say, with links; no tracking sites opened.
const TRACKING_GUIDE = `Package tracking: to find orders and deliveries, search mail (shipped, dispatched, out for delivery, tracking, AWB) and texts (phone_messages) from the last few weeks.
List each shipment, newest first: the store and item, the courier, the tracking number, and the latest status the messages give, with the tracking link from the message itself; when there isn't one, link https://t.17track.net/en#nums=<number>. Don't open tracking sites yourself.`;

export type Send = (event: object) => void;
type TurnOpts = {
  db: Db;
  chat: ChatFn;
  cfgFor: (bot: Bot) => Promise<ModelConfig>;
  bot: Bot;
  conversationId: number;
  send: Send;
  signal?: AbortSignal;
  trace?: Trace;
};

// The skills that come with tools, and whether a bot has each.
const TOOL_SKILLS: Record<string, (b: Bot) => boolean> = { browser: (b) => hasBrowser(b), email: (b) => hasEmail(b), calendar: (b) => hasCalendar(b), machines: (b) => hasShell(b), phone: (b) => hasPhone(b), photos: (b) => !!b.is_master || b.skills.includes("photos"), tools: (b) => !!b.is_master || b.skills.includes("tools") };
// The Tools skill: everyday utilities. Gork has them until a bot takes the skill, like Photos.
const UTILITY_TOOLS = [...fileTools, ...everydayTools, spendingTool, healthTool];
const canDo = (b: Bot) => Object.keys(TOOL_SKILLS).filter((k) => TOOL_SKILLS[k](b));

function delegateTool(bots: Bot[]): Tool {
  const list = bots
    .map((b) => `- ${b.id} (${b.name}), can use: ${canDo(b).join(", ") || "no tools (only writing, reminders and web reading)"}: ${b.persona.slice(0, 160)}`)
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
          part: { type: "string", description: "Only when the message also asks for things other bots or you handle: this bot's part, in the user's words, with any instructions the message gives for it. Empty: the bot gets the whole message." },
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

/** Rebuilds the model-facing history, expanding stored tool calls (delegations and others) back into calls + results. */
// The provider reuses its prompt cache only when a request starts with an earlier request, whole. So nothing that
// was sent before may change: the first system message holds only what stays put between turns, and the time each
// user message was sent goes in a short system message before it, saved with it and resent as is (`context`).
export function toHistory(bot: Bot, msgs: Message[], guide?: string, mail?: string, calendar?: string, extra: string[] = [], own: (k: string) => boolean = (k) => TOOL_SKILLS[k](bot)): ChatMessage[] {
  const shell = own("machines") ? SHELL_GUIDE : undefined;
  const browser = own("browser") ? BROWSER_GUIDE : undefined;
  const out: ChatMessage[] = [{ role: "system", content: [bot.persona, ...extra, guide, shell, mail, calendar, browser, TASKS_GUIDE, FINISH_GUIDE].filter(Boolean).join("\n\n") }];
  for (const m of msgs) {
    if (m.role === "user" && m.context) out.push({ role: "system", content: m.context });
    const calls: ToolRecord[] = [
      ...(m.delegations ?? []).map((d) => ({ id: d.id, name: "delegate", arguments: JSON.stringify({ bot: d.bot }), result: d.result })),
      ...(m.calls ?? []),
    ];
    if (m.role === "assistant" && calls.length) {
      out.push({
        role: "assistant",
        content: null,
        tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
      });
      // Past turns' tool output is trimmed: the reply after it carries what mattered, and replaying it all makes every turn slow.
      for (const c of calls) out.push({ role: "tool", tool_call_id: c.id, content: c.result.length > OLD_RESULT ? `${c.result.slice(0, OLD_RESULT)}… (trimmed)` : c.result });
    }
    if (m.role === "user") out.push({ role: "user", content: [m.content, ...(m.files ?? []).map(fileForModel)].filter(Boolean).join("\n\n") });
    else if (m.content) out.push({ role: "assistant", content: m.content });
  }
  return out;
}

const OLD_RESULT = 400;
/** Mail and calendar tools that only read, so a round's calls of these can run at once. */
const LOCAL_READS = new Set(["email_search", "email_read", "calendar_events", "calendar_busy"]);

// The model sees the last KEEP messages in full; once FOLD more pile up, the older ones are folded into a running summary.
export const KEEP = 40, FOLD = 10;
const SUMMARY_PROMPT = `You keep a running summary of a chat between a user and their assistant.
Merge the summary so far with the new messages into one updated summary, at most 250 words.
Keep what later messages may rely on: the user's requests and preferences, decisions, names, dates, numbers, links, results of actions taken, and anything still open. Drop chit-chat. Reply with the summary only.`;

/** The stored summary and the messages after it: what a turn sends, with no model call in the way. */
function stored(o: TurnOpts): { summary?: string; recent: Message[] } {
  const conv = o.db.conversation(o.conversationId)!;
  return { summary: conv.summary ?? undefined, recent: o.db.messages(o.conversationId, conv.summary_upto) };
}

/** Folds older messages into the running summary. Runs after a reply, in the background, so the next turn uses it. */
async function compact(o: TurnOpts, cfg: ModelConfig): Promise<{ summary?: string; recent: Message[] }> {
  const conv = o.db.conversation(o.conversationId)!;
  const recent = o.db.messages(o.conversationId, conv.summary_upto);
  const prev = conv.summary ?? undefined;
  if (recent.length < KEEP + FOLD) return { summary: prev, recent };
  let cut = recent.length - KEEP;
  while (cut < recent.length && recent[cut].role !== "user") cut++; // keep whole exchanges
  if (cut >= recent.length - 1) return { summary: prev, recent };
  const old = recent.slice(0, cut);
  const transcript = old
    .map((m) => {
      const calls = [...(m.delegations ?? []).map((d) => `delegate to ${d.bot}: ${d.result}`), ...(m.calls ?? []).map((c) => `${c.name} → ${c.result}`)];
      return [`${m.role}: ${m.content}`, ...calls.map((c) => `  [${c.slice(0, 300)}]`)].join("\n");
    })
    .join("\n");
  try {
    let summary = "";
    const ask: ChatMessage[] = [
      { role: "system", content: SUMMARY_PROMPT },
      { role: "user", content: `${prev ? `Summary so far:\n${prev}\n\n` : ""}New messages:\n${transcript}` },
    ];
    for await (const e of o.chat(cfg, ask, undefined, o.signal)) if ("text" in e) summary += e.text;
    if (!summary.trim()) throw new Error("empty summary");
    o.db.setSummary(o.conversationId, summary.trim(), old[old.length - 1].id);
    return { summary: summary.trim(), recent: recent.slice(cut) };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    return { summary: prev, recent }; // try again next turn; nothing is lost meanwhile
  }
}

/** Runs one bot reply for the conversation's latest user message. Streams events via send; saves and returns the reply. */
export async function runTurn(o: TurnOpts): Promise<{ message: Message | null; error?: string }> {
  const { db, bot } = o;
  const mark = (name: string, extra?: Record<string, unknown>) => o.trace?.mark(name, { bot: bot.id, ...extra });
  mark("turn.start");
  const allBots = db.bots();
  const skillBots = bot.is_master ? allBots.filter((b) => !b.is_master) : [];
  // Gork routes: a skill some bot has is that bot's job, start to end, so Gork doesn't get its tools.
  const own = (k: string) => TOOL_SKILLS[k](bot) && !skillBots.some(TOOL_SKILLS[k]);
  const searchKey = !!(await webSecrets.get());
  const photos = own("photos") && (await immich()) ? (await namedPeople()).map((p) => p.name).slice(0, 100) : null;
  const tools = [...webTools(searchKey), ...memoryTools, ...(own("tools") ? UTILITY_TOOLS : []), ...(bot.is_master ? [backupsTool, botsTool] : []), ...(photos ? [photosTool(photos)] : []), ...(skillBots.length ? [delegateTool(skillBots)] : []), ...(own("machines") ? [shellTool] : []), ...(own("email") ? mailTools(db) : []), ...(own("calendar") ? calendarTools(db) : []), ...(own("browser") ? browserTools : []), ...(own("browser") && hasPayments(bot) ? [payTool] : []), ...phoneTools(own("phone"), own("browser")), ...taskTools(bot, allBots)];
  const history: ChatMessage[] = []; // filled once the model config is known (older messages may need summarizing)

  let text = ""; // everything shown to the user so far, across rounds
  let error: string | undefined;
  let nudged = false;
  const delegations: Delegation[] = [];
  const records: ToolRecord[] = [];
  const cards: TaskCard[] = [];
  const shellCards: ShellCard[] = [];
  const files: FileRef[] = []; // photos found this turn, shown under the reply
  const steps: Step[] = [];
  const pageResults: number[] = []; // history indices of browser results holding a full page snapshot
  const acted = () => delegations.length + records.length > 0;
  let stopped = false;
  // Every step (ours and those forwarded from a helper bot) is kept for the saved reply.
  const out = o.send;
  const send = (e: any) => {
    if (e.step) {
      const i = steps.findIndex((x) => x.id === e.step.id);
      i < 0 ? steps.push(e.step) : (steps[i] = e.step);
    }
    out(e);
  };
  o = { ...o, send };
  const onAbort = () => approvals.cancel(o.conversationId); // a pending OK becomes a no
  o.signal?.addEventListener("abort", onAbort);
  let cfg: ModelConfig | undefined;
  let recent: Message[] = [];
  try {
    cfg = { ...(await o.cfgFor(bot)), session: sessionId(db, o.conversationId), mark };
    mark("cfg");
    const s = stored(o);
    recent = s.recent;
    const summary = s.summary;
    mark("compact", { recent: recent.length });
    // The time goes with the message it answers, once: saved, so later turns send exactly the same words.
    const asked = recent.findLast((m) => m.role === "user");
    if (asked && !asked.context) db.setContext(asked.id, (asked.context = now()));
    const earlier = summary ? `Summary of the earlier part of this conversation:\n${summary}` : undefined;
    history.push(...toHistory(bot, recent, skillBots.length ? DELEGATE_GUIDE : undefined, own("email") ? mailGuide(db) : undefined, own("calendar") ? calendarGuide(db) : undefined, [bot.is_master ? undefined : ROLE_GUIDE, memoryGuide(db), WEB_GUIDE(searchKey), own("phone") ? PHONE_GUIDE : undefined, own("browser") && hasPayments(bot) ? paymentGuide(db) : undefined, own("email") || own("phone") ? TRACKING_GUIDE : undefined, earlier].filter((x): x is string => !!x), own));
    mark("history", { systemChars: String(history[0]?.content ?? "").length, messages: history.length });
    for (let round = 0; ; round++) {
      if (o.signal?.aborted) throw new Error("stopped");
      const wrapUp = round >= MAX_ROUNDS;
      if (wrapUp) history.push({ role: "user", content: WRAP_UP });
      const { text: roundText, calls } = await runRound(o, cfg, history, wrapUp ? undefined : tools, text);
      text += roundText;
      if (!calls.length) {
        if (text.trim() || acted() || nudged) break;
        nudged = true; // the model said nothing at all: ask once more instead of returning an empty reply
        history.push({ role: "user", content: NUDGE });
        continue;
      }
      history.push({
        role: "assistant",
        content: roundText.trim() || null,
        tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
      });
      // Reads of one round don't depend on each other: start them all now. Web reads always; mail and calendar reads
      // only when the round changes nothing in mail or the calendar, so a read never overtakes a send or an edit.
      const writes = calls.some((c) => (MAIL_TOOL_NAMES.has(c.name) || CALENDAR_TOOL_NAMES.has(c.name)) && !LOCAL_READS.has(c.name));
      const read = (c: ToolCall): Promise<{ result: string; card?: ShellCard }> | undefined =>
        WEB_TOOL_NAMES.has(c.name) ? runWebTool(c).then((result) => ({ result }))
        : writes || !LOCAL_READS.has(c.name) ? undefined
        : MAIL_TOOL_NAMES.has(c.name) ? (own("email") ? runMailTool(db, bot, c, o.conversationId, () => {}) : undefined)
        : own("calendar") ? runCalendarTool(db, bot, c, o.conversationId, () => {}) : undefined;
      const reads = calls.filter((c) => WEB_TOOL_NAMES.has(c.name) || LOCAL_READS.has(c.name));
      const early = new Map(reads.length > 1 ? reads.flatMap((c) => { const p = read(c); return p ? [[c.id, p] as const] : []; }) : []);
      for (const call of calls) {
        if (o.signal?.aborted) throw new Error("stopped");
        send({ step: { id: call.id, label: stepLabel(call, allBots).label, status: "running" } });
        mark("tool.start", { tool: call.name });
        // Where in the reply this call happened, so its card shows between the text before and after it.
        const at = text.length;
        const card = (c: ShellCard) => o.send({ shell: { ...c, at } });
        // Auto mode as it is now, not when the reply started: turning it on mid-reply applies to the next command.
        const now = { ...bot, auto_mode: db.bot(bot.id)?.auto_mode ?? bot.auto_mode };
        let result: string;
        if (call.name === "delegate") {
          const d = await delegate(o, call, skillBots);
          result = d.result;
          if (d.delegation) delegations.push(d.delegation);
          // Photos the helper found show under Gork's reply too, not only in the helper's chat.
          for (const f of d.files ?? []) if (files.length < 30 && !files.some((x) => x.url === f.url)) files.push(f);
        } else if (call.name === "shell" && own("machines")) {
          const r = await runShellTool(now, call, o.conversationId, card, o.signal);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (MAIL_TOOL_NAMES.has(call.name) && own("email")) {
          const r = await (early.get(call.id) ?? runMailTool(db, now, call, o.conversationId, card));
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (CALENDAR_TOOL_NAMES.has(call.name) && own("calendar")) {
          const r = await (early.get(call.id) ?? runCalendarTool(db, now, call, o.conversationId, card));
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (BROWSER_TOOL_NAMES.has(call.name) && own("browser")) {
          const r = await runBrowserTool(now, call, o.conversationId, card, (b) => o.send({ browser: b }), o.signal, db);
          result = r.result;
          // Page snapshots are big: the saved reply keeps only what was done, and older ones in this turn shrink too.
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result: brief(result) });
          for (const i of pageResults) history[i] = { ...history[i], content: brief(String(history[i].content)) } as ChatMessage;
          pageResults.push(history.length);
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (PHONE_TOOL_NAMES.has(call.name) && phoneTools(own("phone"), own("browser")).some((t) => t.function.name === call.name)) {
          const r = await runPhoneTool(now, call, o.conversationId, card);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (call.name === "photos" && photos) {
          const r = await runPhotosTool(call);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          for (const f of r.files) if (files.length < 30 && !files.some((x) => x.url === f.url)) files.push(f);
        } else if (FILE_TOOL_NAMES.has(call.name) && own("tools")) {
          const r = await runFileTool(call);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          for (const f of r.files) if (files.length < 30 && !files.some((x) => x.url === f.url)) files.push(f);
        } else if (EVERYDAY_TOOL_NAMES.has(call.name) && own("tools")) {
          result = await runEverydayTool(call);
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
        } else if (call.name === "phone_spending" && own("tools")) {
          result = (await runPhoneTool(now, call, o.conversationId, card)).result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
        } else if (call.name === "backups" && bot.is_master) {
          result = await runBackups();
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
        } else if (call.name === "manage_bots" && bot.is_master) {
          const r = await runBotsTool(db, bot, call, o.conversationId, card);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push({ ...r.card, at });
        } else if (call.name === "server_health" && own("tools")) {
          result = await runHealth();
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result: result.length > 2000 ? result.slice(0, 2000) + "\n… (shortened)" : result });
        } else if (WEB_TOOL_NAMES.has(call.name)) {
          result = early.has(call.id) ? (await early.get(call.id)!).result : await runWebTool(call);
          // Page text is big: the saved reply keeps a short version.
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result: result.length > 2000 ? result.slice(0, 2000) + "\n… (shortened)" : result });
        } else if (MEMORY_TOOL_NAMES.has(call.name)) {
          result = runMemoryTool(db, call);
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
        } else if (TASK_TOOL_NAMES.has(call.name)) {
          const r = runTaskTool(db, bot, call, o.conversationId);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) {
            cards.push(r.card);
            o.send({ task: r.card });
          }
        } else {
          result = `Error: unknown tool ${call.name}`;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
        }
        mark("tool.end", { tool: call.name, chars: result.length });
        const done = stepLabel(call, allBots, result);
        send({ step: { id: call.id, ...done, status: /^Error/.test(result) ? "error" : "done" } });
        history.push({ role: "tool", tool_call_id: call.id, content: result });
      }
      // A lone hand-off of the whole message is the answer: the bot got the user's message as written, so its reply
      // needs no rewording, and skipping that saves a whole model call. Not when Gork did other work or handed off a part.
      const handoff = calls.length === 1 && calls[0].name === "delegate" && delegations.length === 1 && !records.length ? delegations.find((d) => d.id === calls[0].id) : undefined;
      if (handoff && !handoff.part && !/^Error/.test(handoff.result)) {
        text += (text.trim() ? "\n\n" : "") + handoff.result;
        break;
      }
      if (wrapUp) break;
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
  const message = db.addMessage(o.conversationId, "assistant", text, { delegations, calls: records, tasks: cards, shell: shellCards, steps, stopped, ...(files.length ? { files } : {}) });
  mark("turn.end", { tools: records.map((r) => r.name), delegated: delegations.map((d) => d.bot) });
  o.send({ done: message });
  // Long chat: fold the oldest messages into the summary now, after the reply, ready for the next turn.
  if (cfg && recent.length + 1 >= KEEP + FOLD) void compact({ ...o, signal: undefined, trace: undefined }, { ...cfg, mark: undefined }).catch(() => {});
  return { message, error };
}

/** One model call. If its stream breaks midway, the partial text is rewound on the client and the round re-run. */
async function runRound(o: TurnOpts, cfg: ModelConfig, history: ChatMessage[], tools: Tool[] | undefined, shown: string) {
  for (let attempt = 0; ; attempt++) {
    let roundText = "";
    let calls: ToolCall[] = [];
    try {
      for await (const ev of o.chat(cfg, history, tools, o.signal)) {
        if ("text" in ev) {
          const piece = !roundText && shown.trim() ? "\n\n" + ev.text : ev.text; // blank line between rounds
          roundText += piece;
          o.send({ delta: piece });
        } else calls = ev.toolCalls;
      }
      return { text: roundText, calls };
    } catch (e) {
      if (o.signal?.aborted) return { text: roundText, calls: [] }; // stopped: keep what was already shown
      if (e instanceof ModelError || attempt >= ROUND_RETRIES) throw e;
      if (roundText) o.send({ rewind: shown }); // drop the half-streamed text before trying again
    }
  }
}

async function delegate(o: TurnOpts, call: ToolCall, bots: Bot[]): Promise<{ result: string; delegation?: Delegation; files?: FileRef[] }> {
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
  const asked = o.db.messagePage(o.conversationId, 20).findLast((m) => m.role === "user");
  const part = typeof (args as any).part === "string" ? (args as any).part.trim().slice(0, 4000) : "";
  const task = part || (asked?.content.trim() ?? "");
  if (!task && !asked?.files?.length) return { result: "Error: there's no user message to hand over" };
  // Don't hand work to a bot that lacks the tools for it.
  const needs = Array.isArray((args as any).needs) ? ((args as any).needs as unknown[]).map(String).filter((k) => k in TOOL_SKILLS) : [];
  const missing = needs.filter((k) => !TOOL_SKILLS[k](target));
  if (missing.length)
    return { result: `Error: ${target.name} can't do this: it doesn't have the ${missing.join(" and ")} skill${missing.length > 1 ? "s" : ""}. ${bots.some((b) => missing.every((k) => TOOL_SKILLS[k](b))) ? "Delegate it to a listed bot that has it." : `Do it yourself, and mention to the user they can turn on ${missing.join(" and ")} for ${target.name} in its settings if they want it to handle these.`}` };

  // A follow-up ("the 877 one") only makes sense to the bot that asked: continue its chat from this conversation, if any.
  const earlier = o.db.messagePage(o.conversationId, 40).flatMap((m) => m.delegations ?? []).findLast((x) => x.bot === target.id);
  const convo = (earlier && o.db.conversation(earlier.conversation_id)) || o.db.createConversation(target.id, task.slice(0, 60));
  // What a follow-up like "give its logs" refers to, when Gork answered the earlier turns itself and the bot never saw them.
  const context = typeof (args as any).context === "string" ? (args as any).context.trim().slice(0, 1000) : "";
  o.db.addMessage(convo.id, "user", context ? `${task}\n\n(Context from the chat with Gork: ${context})` : task, { files: asked?.files });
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
    },
  });
  d.result = sub.message?.content || `Error: ${sub.error ?? "no answer"}`;
  o.send({ delegate: { ...d, status: sub.message ? "done" : "error" } });
  return { result: d.result, delegation: d, files: sub.message?.files };
}

const hasShell = (bot: Bot) => !!bot.is_master || bot.skills.includes("machines");

/** Stable per conversation and unique per install (conversation ids alone repeat across machines). */
/** The provider's session id for a conversation (or a named one-off job, such as "describe"). */
export function sessionId(db: Db, conversationId: number | string) {
  let install = db.getSetting("installId");
  if (!install) db.setSetting("installId", (install = crypto.randomUUID()));
  return `gork-${install}-${conversationId}`;
}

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
  switch (call.name) {
    case "photos":
      return r(`${result ? "Looked through" : "Looking through"} your photos${a.people?.length ? ` of ${people(a.people)}` : ""}${a.query ? ` for “${short(a.query, 40)}”` : ""}`);
    case "delegate": {
      const b = bots.find((x) => x.id === String(a.bot ?? "").toLowerCase());
      return r(`${result ? "Asked" : "Asking"} ${b?.name ?? a.bot ?? "a helper"}`);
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
      const verb = ({ read: "Marking as read", unread: "Marking as unread", archive: "Archiving", trash: "Moving to Trash" } as Record<string, string>)[a.action] ?? "Updating";
      return r(`${verb}: ${n} message${n === 1 ? "" : "s"}`);
    }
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
    case "browser_pay":
      return r(`${denied ? "Didn't pay" : result ? "Paid" : "Paying"} ${short(a.amount ?? "", 20)} to ${short(a.merchant ?? "the site", 40)}`.replace("  ", " "), a.card);
    case "browser_ask_user":
      return r(result ? "You took over the browser" : "Waiting for you in the browser", short(a.reason, 80));
    case "schedule_task":
      return r(`Scheduling “${short(a.title ?? "a task", 50)}”`);
    case "list_tasks":
      return r("Checking your tasks");
    case "cancel_task":
      return r("Cancelling a task");
    case "backups":
      return r(result ? "Checked the backups" : "Checking the backups");
    case "manage_bots":
      return r({ list: result ? "Looked at your bots" : "Looking at your bots", create: `${result ? "Made" : "Making"} ${short(a.name ?? "a bot", 30)}`, delete: result ? "Deleted bots" : "Deleting bots" }[a.action as string] ?? (result ? "Changed a bot" : "Changing a bot"));
    case "server_health":
      return r(result ? "Checked the server's health" : "Checking the server's health");
    case "phone_spending":
      return r(`${result ? "Added up" : "Adding up"} spending from your texts`);
  }
  const label = FILE_TOOL_LABELS[call.name] ?? EVERYDAY_TOOL_LABELS[call.name];
  if (label) return r(label(a, !!result));
  return r(call.name);
}
