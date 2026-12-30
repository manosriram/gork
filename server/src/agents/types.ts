import type { PlanStep } from "../db";
import type { Mark } from "../trace";

/** How long a CLI waits for one of Gork's tools. An approval stays open for an hour, and a hand-off can take several. */
export const TOOL_WAIT_MS = 6 * 60 * 60_000;

// ---- What every engine (an agent CLI that runs its own loop) takes and gives back ----

/** One thing the engine reports while a turn runs. Gork's own tools don't show here: they report from exec(). */
export type AgentEvent =
  | { text: string }
  | { step: { id: string; label: string; status: "running" | "done" | "error"; detail?: string } }
  | { plan: PlanStep[] };

/** A built-in tool of the CLI asking to run (only when the skill may use the CLI's own tools). */
export type PermissionAsk = { tool: string; detail: string };

export type AgentTurn = {
  /** Which Gork session this is: one per chat, or a one-off for a reply that runs beside another. */
  key: string;
  /** The model id as the CLI knows it (without the "claude-code:" / "agy:" prefix). */
  model: string;
  /** The session's own folder: the CLI's working directory. */
  cwd: string;
  /** Gork's system prompt for this bot (persona and guides). */
  system: string;
  /** This turn's message, with the time and anything else that goes with it. */
  prompt: string;
  /** The chat so far, for a session that starts fresh (the CLI has no memory of it). Goes before the prompt. */
  seed?: string;
  /** Pictures that go with the message, as data: URLs. */
  images?: string[];
  /** Where the CLI reaches Gork's tools (MCP over HTTP, loopback only). */
  mcpUrl: string;
  /** The CLI's own session id from an earlier turn, to carry on from. */
  resume?: string;
  /** The skill may use the CLI's built-in tools (files, shell, web). */
  native: boolean;
  /** Built-in tools run without asking. */
  auto: boolean;
  permission: (ask: PermissionAsk) => Promise<boolean>;
  onEvent: (e: AgentEvent) => void;
  signal: AbortSignal;
  mark?: Mark;
};

/** `resume`: the CLI's session id, saved for the next turn. `error`: a one-line message for the user. */
export type AgentResult = { resume?: string; stopped?: boolean; error?: string };

/** `error`: why it can't be used, or (with `flaky`) what went wrong with a check that may pass next time. */
export type EngineStatus = { installed: boolean; version?: string; signedIn?: boolean; error?: string; flaky?: boolean; path?: string };

export type EngineModel = { id: string; name: string; vision?: boolean };

export interface Engine {
  id: "opencode" | "claude-code" | "agy";
  name: string;
  /** The CLI gives up on a tool call after a fixed time: slower ones are answered in parts (see turn.ts). */
  toolLimitMs?: number;
  /** Finds the CLI and whether it's signed in. Kept for a minute; `force` asks again. */
  probe(force?: boolean): Promise<EngineStatus>;
  /** Asks the CLI for its models; empty when it can't say. The registry keeps the answer (see modelsOf). */
  models(): Promise<EngineModel[]>;
  /** What to offer until the CLI has said. */
  fallback?: EngineModel[];
  run(t: AgentTurn): Promise<AgentResult>;
  /** Drops what the engine holds for a Gork session (its process or CLI session). */
  forget(key: string): void;
  /** Like forget, and deletes what the CLI itself saved of the session on disk (an erased or incognito chat). */
  erase(key: string, session: string | undefined, cwd: string): Promise<void>;
  /** Stops every process the engine started. */
  shutdown(): Promise<void>;
}
