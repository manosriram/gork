import type { Bot } from "./db";
import type { Tool, ToolCall } from "./llm";
import { approvals, type ShellCard } from "./shell";

// ---- ask_user: a bot stops for a decision only the user can make, shown as buttons ----

export const ASK_GUIDE = `If you have ask_user, use it only when guessing would cost money or can't be undone (which showtime to book, which of three flights). Otherwise pick sensibly and say what you picked.`;

export const askTool: Tool = {
  type: "function",
  function: {
    name: "ask_user",
    description: "Ask the user to choose, shown as buttons, and wait for the answer. Only when a wrong guess would cost money or can't be undone.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "One short question" },
        options: { type: "array", items: { type: "string" }, description: "2 to 6 short choices" },
        allow_other: { type: "boolean", description: "Let the user write their own answer too" },
      },
      required: ["question", "options"],
    },
  },
};

/** Asks and waits; the result tells the model what the user chose, or that they skipped. */
export async function runAskUser(bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void, taskId?: number): Promise<{ result: string; card?: ShellCard }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const question = String(a.question ?? "").trim().slice(0, 300);
  const options = (Array.isArray(a.options) ? a.options : []).map((o: unknown) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 6) as string[];
  if (!question) return { result: "Error: question is required" };
  if (options.length < 2 && !a.allow_other) return { result: "Error: give at least 2 options, or allow_other for a free answer" };
  const allow_other = a.allow_other === true;
  const c: ShellCard = { id: call.id, kind: "question", command: question, reason: "Needs your choice", status: "pending", options, allow_other, task_id: taskId };
  const { approval, reply } = approvals.ask({ bot_id: bot.id, bot_name: bot.name, command: question, reason: "Needs your choice", kind: "question", options, allow_other, task_id: taskId, conversation_id: conversationId });
  card({ ...c, approval: approval.id });
  const answer = await reply;
  // An app from before ask_user can only say yes: that's not a choice.
  if (!answer) {
    const done: ShellCard = { ...c, status: "denied", output: "Skipped" };
    card(done);
    return { result: "The user skipped the question. Pick sensibly if it's safe and say what you picked; if it isn't, stop and tell them what you need.", card: done };
  }
  const done: ShellCard = { ...c, status: "done", output: answer };
  card(done);
  return { result: options.includes(answer) ? `The user picked: ${answer}` : `The user wrote: ${answer}`, card: done };
}
