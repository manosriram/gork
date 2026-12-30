// What the server's API sends (server/src/main.ts), as far as this page uses it.

export type JobState = "waiting" | "working" | "done" | "failed";
export type PlanStep = { title: string; status: "pending" | "doing" | "done" };
export type Job = {
  id: number; bot_id: string; title: string; created_at: string; last_at: string;
  helpers: { id: number; bot_id: string; title: string }[];
  state: JobState; note: string; task: { id: number; title: string } | null; plan: PlanStep[] | null;
};
export type Step = { id: string; label: string; status: "running" | "done" | "error"; detail?: string };
export type FileRef = { name: string; url: string; size: number };
/** What the message box sends. */
export type Draft = { content: string; files: FileRef[]; incognito: boolean };
export type Delegation = { id: string; bot: string; task: string; conversation_id: number; result: string; part?: boolean };
export type TaskCard = { id: number; title: string; action: string; when: string };
export type ShellCard = {
  id: string; kind?: string; options?: string[]; command: string; reason: string;
  status: "pending" | "running" | "done" | "denied" | "stopped";
  approval?: string; exit_code?: number | null; output?: string; at?: number; interrupted?: boolean; pay_url?: string;
};
export type Message = {
  id: number; conversation_id: number; role: "user" | "assistant"; content: string; created_at: string;
  delegations?: Delegation[]; tasks?: TaskCard[]; shell?: ShellCard[]; steps?: Step[]; stopped?: boolean; files?: FileRef[]; plan?: PlanStep[];
};
export type Approval = {
  id: string; bot_id: string; bot_name: string; command: string; reason: string; kind?: string;
  options?: string[]; allow_other?: boolean; conversation_id: number; created_at: number; revived?: boolean;
};
export type RunMark = "running" | "failed" | "partly" | "quiet" | "done";
export type TaskRun = { id: number; started_at: number; finished_at: number | null; status: "running" | "ok" | "error"; outcome?: "partly" | "failed" | null; summary: string; conversation_id: number | null; quiet?: number };
export type Task = {
  id: number; bot_id: string; title: string; prompt: string; action: "remind" | "run"; cron: string | null; run_at: number | null; next_run_at: number | null;
  enabled: number; condition?: string | null; until_at?: number | null; last_result?: string | null; when: string; last: TaskRun | null; recent: RunMark[]; running: boolean;
};
export type Bot = {
  id: string; name: string; persona: string; skills: string[]; autonomy: string; auto_mode: boolean; native_tools: boolean; model: string | null;
  use_for: string; enabled: boolean; color: string; icon: string; is_master: number;
};
export type Cli = {
  id: "claude-code" | "agy" | "opencode"; name: string; status: "healthy" | "needs_auth" | "not_installed" | "degraded"; installed: boolean; signedIn: boolean | null;
  version: string | null; latencyMs: number; checkedAt: number; authHint: string | null; error: string | null; installing?: boolean;
};
export type Model = { id: string; name: string; vision?: boolean; provider?: string };
export type Settings = { model: string; models: Model[]; modelsError?: string; hasApiKey: boolean; vision: "auto" | "on" | "off"; visionModel: boolean };
export type Integration = { id: string; name: string; status: "connected" | "attention" | "off"; detail: string };
export type BrowserTab = { conversation_id: number; url: string; title: string; v: number };
