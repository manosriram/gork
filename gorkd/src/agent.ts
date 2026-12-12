import type { Bot, Db, Delegation, Message, Step, TaskCard, ToolRecord } from "./db";
import { ModelError, type ChatFn, type ChatMessage, type ModelConfig, type Tool, type ToolCall } from "./llm";
import { CALENDAR_TOOL_NAMES, calendarGuide, calendarTools, hasCalendar, runCalendarTool } from "./google";
import { hasEmail, MAIL_TOOL_NAMES, mailGuide, mailTools, runMailTool } from "./mail";
import { approvals, runShellTool, SHELL_GUIDE, shellTool, type ShellCard } from "./shell";
import { runTaskTool, TASK_TOOL_NAMES, TASKS_GUIDE, taskTools } from "./tasks";

// Runaway guard only. Reaching it doesn't fail the turn: the bot is asked to wrap up and answer.
export const MAX_ROUNDS = 40;
const ROUND_RETRIES = 2; // re-runs of a round whose stream broke midway (connection-level retries live in streamChat)

const FINISH_GUIDE = `Keep going until the task is completely done. Don't stop halfway, don't ask the user to say "continue",
and only ask a question when you truly can't proceed without the answer.`;
const WRAP_UP = "You've used a lot of steps. Stop using tools now and tell the user what you did and where things stand.";
const NUDGE = "Your last reply was empty. Please continue and finish the task.";

const DELEGATE_GUIDE = `Do things yourself whenever you can, including quick shell commands and reminders.
Hand a task to one of the bots listed in the delegate tool only when its skills clearly fit better (for example a multi-step job in its area).
Those are the only bots there are: never invent, create or suggest new bots, and never delegate to one that isn't listed.
A bot you delegate to can't see this conversation, so give it every detail it needs. Afterwards, tell the user the outcome in a sentence or two.`;

export type Send = (event: object) => void;
type TurnOpts = {
  db: Db;
  chat: ChatFn;
  cfgFor: (bot: Bot) => Promise<ModelConfig>;
  bot: Bot;
  conversationId: number;
  send: Send;
  signal?: AbortSignal;
};

function delegateTool(bots: Bot[]): Tool {
  const list = bots
    .map((b) => `- ${b.id} (${b.name})${b.skills.length ? `, skills: ${b.skills.join(", ")}` : ""}: ${b.persona.slice(0, 160)}`)
    .join("\n");
  return {
    type: "function",
    function: {
      name: "delegate",
      description: `Hand a task to a specialist bot and get its answer back.\nBots:\n${list}`,
      parameters: {
        type: "object",
        properties: {
          bot: { type: "string", enum: bots.map((b) => b.id), description: "Which bot" },
          task: { type: "string", description: "What the bot should do, with all the details it needs" },
        },
        required: ["bot", "task"],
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
export function toHistory(bot: Bot, msgs: Message[], guide?: string, mail?: string, calendar?: string): ChatMessage[] {
  const shell = hasShell(bot) ? SHELL_GUIDE : undefined;
  const out: ChatMessage[] = [{ role: "system", content: [bot.persona, guide, shell, mail, calendar, TASKS_GUIDE, FINISH_GUIDE, now()].filter(Boolean).join("\n\n") }];
  for (const m of msgs) {
    const calls: ToolRecord[] = [
      ...(m.delegations ?? []).map((d) => ({ id: d.id, name: "delegate", arguments: JSON.stringify({ bot: d.bot, task: d.task }), result: d.result })),
      ...(m.calls ?? []),
    ];
    if (m.role === "assistant" && calls.length) {
      out.push({
        role: "assistant",
        content: null,
        tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })),
      });
      for (const c of calls) out.push({ role: "tool", tool_call_id: c.id, content: c.result });
    }
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.content) out.push({ role: "assistant", content: m.content });
  }
  return out;
}

/** Runs one bot reply for the conversation's latest user message. Streams events via send; saves and returns the reply. */
export async function runTurn(o: TurnOpts): Promise<{ message: Message | null; error?: string }> {
  const { db, bot } = o;
  const allBots = db.bots();
  const skillBots = bot.is_master ? allBots.filter((b) => !b.is_master) : [];
  const tools = [...(skillBots.length ? [delegateTool(skillBots)] : []), ...(hasShell(bot) ? [shellTool] : []), ...(hasEmail(bot) ? mailTools(db) : []), ...(hasCalendar(bot) ? calendarTools(db) : []), ...taskTools(bot, allBots)];
  const history = toHistory(bot, db.messages(o.conversationId), skillBots.length ? DELEGATE_GUIDE : undefined, hasEmail(bot) ? mailGuide(db) : undefined, hasCalendar(bot) ? calendarGuide(db) : undefined);

  let text = ""; // everything shown to the user so far, across rounds
  let error: string | undefined;
  let nudged = false;
  const delegations: Delegation[] = [];
  const records: ToolRecord[] = [];
  const cards: TaskCard[] = [];
  const shellCards: ShellCard[] = [];
  const steps: Step[] = [];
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
  try {
    const cfg = { ...(await o.cfgFor(bot)), session: sessionId(db, o.conversationId) };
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
      for (const call of calls) {
        if (o.signal?.aborted) throw new Error("stopped");
        send({ step: { id: call.id, label: stepLabel(call, allBots).label, status: "running" } });
        let result: string;
        if (call.name === "delegate") {
          const d = await delegate(o, call, skillBots);
          result = d.result;
          if (d.delegation) delegations.push(d.delegation);
        } else if (call.name === "shell" && hasShell(bot)) {
          const r = await runShellTool(bot, call, o.conversationId, (c) => o.send({ shell: c }), o.signal);
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push(r.card);
        } else if (MAIL_TOOL_NAMES.has(call.name) && hasEmail(bot)) {
          const r = await runMailTool(db, bot, call, o.conversationId, (c) => o.send({ shell: c }));
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push(r.card);
        } else if (CALENDAR_TOOL_NAMES.has(call.name) && hasCalendar(bot)) {
          const r = await runCalendarTool(db, bot, call, o.conversationId, (c) => o.send({ shell: c }));
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push(r.card);
        } else if (TASK_TOOL_NAMES.has(call.name)) {
          const r = runTaskTool(db, bot, call);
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
        const done = stepLabel(call, allBots, result);
        send({ step: { id: call.id, ...done, status: /^Error/.test(result) ? "error" : "done" } });
        history.push({ role: "tool", tool_call_id: call.id, content: result });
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
  text = text.trim();
  if (!text && !acted() && !stopped) return { message: null, error };
  const message = db.addMessage(o.conversationId, "assistant", text, { delegations, calls: records, tasks: cards, shell: shellCards, steps, stopped });
  o.send({ done: message });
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

async function delegate(o: TurnOpts, call: ToolCall, bots: Bot[]): Promise<{ result: string; delegation?: Delegation }> {
  let args: { bot?: unknown; task?: unknown };
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const want = String(args.bot ?? "").toLowerCase();
  const target = bots.find((b) => b.id === want || b.name.toLowerCase() === want);
  if (!target) return { result: `Error: no bot "${args.bot}". Use one of: ${bots.map((b) => b.id).join(", ")}` };
  const task = typeof args.task === "string" ? args.task.trim() : "";
  if (!task) return { result: "Error: task is required" };

  const convo = o.db.createConversation(target.id, task.slice(0, 60));
  o.db.addMessage(convo.id, "user", task);
  const d: Delegation = { id: call.id, bot: target.id, task, conversation_id: convo.id, result: "" };
  o.send({ delegate: { ...d, status: "working" } });

  const sub = await runTurn({
    ...o,
    bot: target,
    conversationId: convo.id,
    send: (e: any) => {
      if (e.delta) o.send({ delegateDelta: { id: d.id, delta: e.delta } });
      if (e.shell) o.send({ shell: e.shell }); // so approval cards show where the user is
      if (e.step) o.send({ step: { ...e.step, id: `${d.id}/${e.step.id}`, label: `${target.name}: ${e.step.label}` } });
    },
  });
  d.result = sub.message?.content || `Error: ${sub.error ?? "no answer"}`;
  o.send({ delegate: { ...d, status: sub.message ? "done" : "error" } });
  return { result: d.result, delegation: d };
}

const hasShell = (bot: Bot) => !!bot.is_master || bot.skills.includes("machines");

/** Stable per conversation and unique per install (conversation ids alone repeat across machines). */
function sessionId(db: Db, conversationId: number) {
  let install = db.getSetting("installId");
  if (!install) db.setSetting("installId", (install = crypto.randomUUID()));
  return `gork-${install}-${conversationId}`;
}

/** Plain-words label for a tool call, shown live in the chat. With `result`, the finished wording and a short detail. */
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
    case "schedule_task":
      return r(`Scheduling “${short(a.title ?? "a task", 50)}”`);
    case "list_tasks":
      return r("Checking your tasks");
    case "cancel_task":
      return r("Cancelling a task");
  }
  return r(call.name);
}
