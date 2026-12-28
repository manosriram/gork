import { mkdirSync } from "node:fs";
import type { Message, PlanStep, Step } from "../db";
import type { Mark } from "../trace";
import { attach, mcpReady, mcpUrl, type Toolbox } from "./mcpserve";
import { sessionDir } from "./registry";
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
  const detach = attach(o.key, o.box);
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
