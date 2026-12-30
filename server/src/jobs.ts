import type { Db, PlanStep } from "./db";
import { approvals, running } from "./shell";

// A job is a chat as the apps' Jobs list shows it: how it stands, and one line on where it's got to.

export type JobState = "waiting" | "working" | "done" | "failed";
type Progress = { step?: string; plan?: PlanStep[] };

/** What each reply in progress is doing now, by chat, for apps that aren't the one receiving it. */
const progress = new Map<number, Progress>();

/** Notes an event of a chat's reply (the same ones its stream carries). */
export function noteProgress(id: number, e: { step?: { label: string; status: string }; plan?: PlanStep[] }) {
  if (!e.step && !e.plan) return;
  const p = progress.get(id) ?? {};
  if (e.step?.status === "running") p.step = e.step.label;
  if (e.plan) p.plan = e.plan;
  progress.set(id, p);
}
export const endProgress = (id: number) => void progress.delete(id);

/** The first line that says something, without its Markdown. */
export function firstLine(text: string, max = 160): string {
  for (const raw of text.split("\n")) {
    const s = raw
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|`)/g, "")
      .trim();
    if (!/[\p{L}\p{N}]/u.test(s)) continue; // a rule, a fence, a table's divider
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  }
  return "";
}

/** What an approval asks, in one line. */
export const asks = (a: { kind?: string; command: string; reason: string }) =>
  !a.kind ? `Run ${firstLine(a.command)}` : a.kind === "question" || /^Pay /.test(a.command) ? firstLine(a.command) : firstLine(a.reason || a.command);

/** A chat's state for the Jobs list. Its helpers' asks and work count as its own. */
export function jobOf(db: Db, c: { id: number; helpers: { id: number }[] }) {
  const ids = [c.id, ...c.helpers.map((h) => h.id)];
  const { last, run } = db.chatEnd(c.id);
  const task = run ? { id: run.task_id, title: run.title } : null;
  const plan = progress.get(c.id)?.plan ?? null;
  const is = (state: JobState, note: string) => ({ state, note, task, plan: running.has(c.id) ? plan : null });

  const ask = approvals.list().find((a) => ids.includes(a.conversation_id));
  if (ask) return is("waiting", asks(ask));
  const busy = ids.find((id) => running.has(id));
  if (busy !== undefined) return is("working", progress.get(c.id)?.step ?? progress.get(busy)?.step ?? "Thinking…");
  if (run && run.status !== "running") return is(run.status === "error" || run.outcome === "failed" ? "failed" : "done", firstLine(run.summary));
  if (!last) return is("done", "");
  if (last.role === "user") return is("failed", "Ended without an answer");
  if (last.interrupted) return is("failed", "Interrupted by a restart");
  if (last.stopped) return is("done", "Stopped");
  return is("done", firstLine(last.content));
}
