import type { Bot, Db, Delegation, Message, TaskCard, ToolRecord } from "./db";
import { ModelError, type ChatFn, type ChatMessage, type ModelConfig, type Tool, type ToolCall } from "./llm";
import { hasEmail, MAIL_TOOL_NAMES, mailGuide, mailTools, runMailTool } from "./mail";
import { runShellTool, SHELL_GUIDE, shellTool, type ShellCard } from "./shell";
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
export function toHistory(bot: Bot, msgs: Message[], guide?: string, mail?: string): ChatMessage[] {
  const shell = hasShell(bot) ? SHELL_GUIDE : undefined;
  const out: ChatMessage[] = [{ role: "system", content: [bot.persona, guide, shell, mail, TASKS_GUIDE, FINISH_GUIDE, now()].filter(Boolean).join("\n\n") }];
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
  const tools = [...(skillBots.length ? [delegateTool(skillBots)] : []), ...(hasShell(bot) ? [shellTool] : []), ...(hasEmail(bot) ? mailTools(db) : []), ...taskTools(bot, allBots)];
  const history = toHistory(bot, db.messages(o.conversationId), skillBots.length ? DELEGATE_GUIDE : undefined, hasEmail(bot) ? mailGuide(db) : undefined);

  let text = ""; // everything shown to the user so far, across rounds
  let error: string | undefined;
  let nudged = false;
  const delegations: Delegation[] = [];
  const records: ToolRecord[] = [];
  const cards: TaskCard[] = [];
  const shellCards: ShellCard[] = [];
  const acted = () => delegations.length + records.length > 0;
  try {
    const cfg = { ...(await o.cfgFor(bot)), session: sessionId(db, o.conversationId) };
    for (let round = 0; ; round++) {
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
        let result: string;
        if (call.name === "delegate") {
          const d = await delegate(o, call, skillBots);
          result = d.result;
          if (d.delegation) delegations.push(d.delegation);
        } else if (call.name === "shell" && hasShell(bot)) {
          const r = await runShellTool(bot, call, o.conversationId, (c) => o.send({ shell: c }));
          result = r.result;
          records.push({ id: call.id, name: call.name, arguments: call.arguments, result });
          if (r.card) shellCards.push(r.card);
        } else if (MAIL_TOOL_NAMES.has(call.name) && hasEmail(bot)) {
          const r = await runMailTool(db, bot, call, o.conversationId, (c) => o.send({ shell: c }));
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
        history.push({ role: "tool", tool_call_id: call.id, content: result });
      }
      if (wrapUp) break;
    }
  } catch (e) {
    error = (e as Error).message;
    o.send({ error });
  }
  // Keep whatever arrived, even after an error.
  text = text.trim();
  if (!text && !acted()) return { message: null, error };
  const message = db.addMessage(o.conversationId, "assistant", text, { delegations, calls: records, tasks: cards, shell: shellCards });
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
      if (e instanceof ModelError || o.signal?.aborted || attempt >= ROUND_RETRIES) throw e;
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
