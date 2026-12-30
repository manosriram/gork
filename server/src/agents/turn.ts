import { mkdirSync } from "node:fs";
import type { Message, PlanStep, Step } from "../db";
import type { Mark } from "../trace";
import { attach, mcpReady, mcpUrl, type Toolbox, type ToolResult } from "./mcpserve";
import { eraseSession, sessionDir } from "./registry";
import type { AgentResult, Engine, PermissionAsk } from "./types";

// ---- One reply on an agent CLI: Gork's tools go to it over MCP, and what it does comes back as Gork's events ----

export type AgentRun = {
  engine: Engine;
  /** The CLI's own model id. */
  model: string;
  /** The Gork session: "c<conversation id>", or a one-off for a reply beside another. */
  key: string;
  system: string;
  prompt: string;
  seed?: string;
  images?: string[];
  box: Toolbox;
  native: boolean;
  auto: boolean;
  /** A task run: nobody is there to say yes, so the CLI's own tools are refused (approvals would say yes to all). */
  scheduled: boolean;
  resume?: string;
  ask: (a: PermissionAsk) => Promise<boolean>;
  onText: (text: string) => void;
  onStep: (s: Step) => void;
  onPlan: (p: PlanStep[]) => void;
  signal: AbortSignal;
  mark?: Mark;
};

export async function runAgent(o: AgentRun): Promise<AgentResult> {
  if (!mcpReady()) return { error: "Gork's tool server isn't up yet. Try again in a moment." };
  const detach = attach(o.key, o.engine.toolLimitMs ? patient(o.box, o.engine.toolLimitMs) : o.box);
  o.mark?.("agent.start", { engine: o.engine.id, model: o.model });
  const cwd = sessionDir(o.engine.id, o.key);
  try {
    mkdirSync(cwd, { recursive: true });
    const r = await o.engine.run({
      key: o.key,
      model: o.model,
      cwd,
      system: o.system,
      prompt: o.prompt,
      seed: o.seed,
      images: o.images,
      mcpUrl: mcpUrl(o.key),
      resume: o.resume,
      native: o.native,
      auto: o.auto && !o.scheduled,
      permission: (a) => (o.scheduled || o.signal.aborted ? Promise.resolve(false) : o.ask(a)),
      onEvent: (e) => ("text" in e ? o.onText(e.text) : "step" in e ? o.onStep(e.step) : o.onPlan(e.plan)),
      signal: o.signal,
      mark: o.mark,
    });
    o.mark?.("agent.end", { error: r.error, stopped: r.stopped });
    return r;
  } catch (e) {
    return { error: `${o.engine.name}: ${(e as Error).message}` };
  } finally {
    detach();
  }
}

const WAIT = "still_waiting";
/** For a CLI that gives up on slow tool calls: a call that takes longer is answered with a number to ask again with. */
export function patient(box: Toolbox, limitMs: number): Toolbox {
  const slow = new Map<string, Promise<ToolResult>>();
  let n = 0;
  const upTo = async (id: string, job: Promise<ToolResult>): Promise<ToolResult> => {
    let timer: ReturnType<typeof setTimeout>;
    const r = await Promise.race([job, new Promise<null>((done) => (timer = setTimeout(() => done(null), limitMs)))]).finally(() => clearTimeout(timer));
    if (r) return slow.delete(id), r;
    slow.set(id, job);
    return { text: `Not finished yet: it's still running, or waiting for the user's OK. Call ${WAIT} with {"id": "${id}"} now to keep waiting for its result. Don't start it again, and don't end your turn before it's back.` };
  };
  return {
    tools: [...box.tools, { type: "function", function: { name: WAIT, description: "Keeps waiting for a tool call that said it isn't finished yet, and returns its result.", parameters: { type: "object", properties: { id: { type: "string", description: "The id it gave" } }, required: ["id"] } } }],
    call: async (name, args) => {
      if (name !== WAIT) return upTo(String(++n), box.call(name, args));
      let id = "";
      try { id = String(JSON.parse(args).id); } catch {}
      const job = slow.get(id);
      return job ? upTo(id, job) : { text: `Error: nothing is waiting under "${id}"`, error: true };
    },
  };
}

/** One question to a model, without tools or a chat: `system` says what to write, and the answer comes back as text. */
export async function complete(engine: Engine, model: string, system: string, prompt: string, signal: AbortSignal = AbortSignal.timeout(120_000)): Promise<string> {
  const key = `once-${crypto.randomUUID().slice(0, 12)}`;
  let text = "", session: string | undefined;
  try {
    const none = async () => false;
    const r = await runAgent({
      engine, model, key, system, prompt, signal, box: { tools: [], call: async () => ({ text: "Error: no tools here", error: true }) },
      native: false, auto: false, scheduled: true, ask: none, onText: (t) => void (text += t), onStep: () => {}, onPlan: () => {},
    });
    session = r.resume;
    if (r.error) throw new Error(r.error);
    if (r.stopped) throw new Error("Stopped before it answered");
    return text.trim();
  } finally {
    void eraseSession(key, session ? { engine: engine.id, id: session } : null);
  }
}

const SEED_CHARS = 24_000;

/** The chat so far, for a CLI session that starts without it: the summary, then the latest messages that fit. */
export function seedText(summary: string | undefined, earlier: Message[]): string | undefined {
  const lines: string[] = [];
  let size = 0;
  for (const m of [...earlier].reverse()) {
    const calls = [...(m.delegations ?? []).map((d) => `(handed to ${d.bot}: ${clip(d.result, 300)})`), ...(m.calls ?? []).map((c) => `(${c.name} → ${clip(c.result, 200)})`)];
    const line = `${m.role === "user" ? "User" : "You"}: ${[m.content, ...calls].filter(Boolean).join("\n")}`;
    if (size + line.length > SEED_CHARS) break;
    lines.unshift(line);
    size += line.length;
  }
  if (!summary && !lines.length) return undefined;
  return [
    "<earlier_in_this_chat>",
    "This chat started before this session. What was said so far, for context:",
    ...(summary ? [`Summary of the start: ${summary}`] : []),
    ...lines,
    "</earlier_in_this_chat>",
  ].join("\n");
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);
