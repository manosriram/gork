import type { Job, RunMark, ShellCard, Step, Task, TaskRun } from "./types";

/** The server's times are UTC without saying so ("2026-12-29 11:12:00"). */
export const utc = (s: string) => new Date(s.replace(" ", "T") + "Z");

export const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
/** Whole days from `d` to now's day: 0 today, 1 yesterday, -1 tomorrow. */
export const daysAgo = (d: Date, now = new Date()) => Math.round((midnight(now) - midnight(d)) / 86_400_000);

export function day(d: Date, now = new Date()): string {
  const n = daysAgo(d, now);
  if (n === 0) return "Today";
  if (n === 1) return "Yesterday";
  if (n === -1) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: Math.abs(n) < 7 ? "long" : undefined, day: Math.abs(n) < 7 ? undefined : "numeric", month: Math.abs(n) < 7 ? undefined : "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
export const dayTime = (d: Date, now = new Date()) => `${day(d, now)}, ${clock(d)}`;

export type Group = { name: string; jobs: Job[] };
/** The sidebar's lists: what needs the user, what's going, then the rest by day. */
export function groupJobs(jobs: Job[], now = new Date()): Group[] {
  const out: Group[] = ["Needs you", "Working", "Done today", "Yesterday", "Earlier"].map((name) => ({ name, jobs: [] }));
  for (const j of jobs) {
    const n = daysAgo(utc(j.last_at), now);
    out[j.state === "waiting" ? 0 : j.state === "working" ? 1 : n <= 0 ? 2 : n === 1 ? 3 : 4].jobs.push(j);
  }
  return out.filter((g) => g.jobs.length);
}

export const greeting = (h = new Date().getHours()) => (h < 5 ? "Still up?" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");

/** How a run went, in one line. A check that found nothing new says so before what it found. */
export function runLine(r: Pick<TaskRun, "status" | "summary" | "quiet">): string {
  const line = r.summary.split("\n")[0], found = line.replace(/^(Yes|Not yet): /, "");
  return (r.quiet && r.status === "ok" ? `Nothing new. ${found.charAt(0).toUpperCase()}${found.slice(1)}`.trim() : line).slice(0, 140);
}

/** One line under a repeat's ten bars. */
export function runsNote(t: Pick<Task, "condition" | "recent">): string {
  const n = (m: RunMark) => t.recent.filter((x) => x === m).length;
  if (!t.recent.length) return "Hasn't run yet";
  if (n("failed")) return `${n("failed")} failed of last ${t.recent.length}`;
  if (n("partly")) return `${n("partly")} not finished`;
  if (t.condition) return n("done") ? `Told you ${n("done") === 1 ? "once" : `${n("done")} times`}` : "Quiet so far";
  return t.recent.length === 1 ? "Ran once, fine" : `Last ${t.recent.length} all fine`;
}

/** An approval's text as a heading and labelled rows: "Pay ₹640\nCard: Visa" → ["Pay ₹640", [["Card", "Visa"]], ""]. */
export function askParts(a: { command: string; reason: string; kind?: string }): { title: string; rows: [string, string][]; rest: string } {
  if (!a.kind) return { title: a.reason || "Run a command", rows: [], rest: a.command };
  const lines = a.command.split("\n"), rows: [string, string][] = [], rest: string[] = [];
  let title = "";
  for (const l of lines) {
    const m = /^([A-Z][\w ]{1,16}): (.+)$/.exec(l);
    if (m && !rest.length) rows.push([m[1], m[2]]);
    else if (!title && !rows.length) title = l;
    else rest.push(l);
  }
  // The first line is the heading only when it says what happens; mail and calendar cards say that in `reason`.
  if (!title || (a.kind !== "payment" && a.kind !== "question" && a.reason && !/^(This|Needs|Your turn)/.test(a.reason))) {
    if (title) rest.unshift(title);
    title = a.reason || title;
  }
  return { title, rows, rest: rest.join("\n").trim() };
}

/** A reply's text with its cards where they happened. */
export function weave(text: string, cards: ShellCard[]): ({ text: string } | { card: ShellCard })[] {
  const out: ({ text: string } | { card: ShellCard })[] = [];
  let from = 0;
  for (const card of [...cards].sort((a, b) => (a.at ?? text.length) - (b.at ?? text.length))) {
    const at = Math.min(text.length, Math.max(from, card.at ?? text.length));
    if (text.slice(from, at).trim()) out.push({ text: text.slice(from, at) });
    out.push({ card });
    from = at;
  }
  if (text.slice(from).trim()) out.push({ text: text.slice(from) });
  return out;
}

export const isPicture = (f: { name: string; url: string }) => f.url.startsWith("/api/photos/") || /\.(png|jpe?g|gif|webp|avif)$/i.test(f.name);
export const size = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** The word being typed after "@" at the cursor, or null. */
export function atWord(text: string, cursor: number): { from: number; word: string } | null {
  const m = /(^|\s)@([\p{L}\p{N}_-]*)$/u.exec(text.slice(0, cursor));
  return m ? { from: cursor - m[2].length - 1, word: m[2].toLowerCase() } : null;
}

/** What a skill is for: its own words for it, or the first thing its instructions say, turned to the user. */
export function about(b: { use_for: string; persona: string }): string {
  if (b.use_for) return b.use_for;
  const said = b.persona.split(/[.\n]/).map((s) => s.trim()).filter(Boolean), first = said.find((s) => !/^(you are|#)/i.test(s)) ?? "";
  const verb = /^You (\w+)/.exec(first)?.[1];
  let s = first;
  if (verb && !["can", "will", "must", "should", "have", "do"].includes(verb)) {
    const does = /[^aeou]y$/.test(verb) ? `${verb.slice(0, -1)}ies` : verb + (/(s|x|z|ch|sh|o)$/.test(verb) ? "es" : "s");
    s = does[0].toUpperCase() + does.slice(1) + first.slice(4 + verb.length);
  }
  return s.split(":")[0].replace(/the user['’]s/g, "your").replace(/the user/g, "you").slice(0, 140);
}

/** A run's prompt as the user knows it, or null for something they wrote. The server adds instructions around it (runPrompt in tasks.ts). */
export function runAsk(text: string): { title: string; prompt: string } | null {
  const m = /^(?:Scheduled|Watch) task "(.*?)":\s*([\s\S]*)$/.exec(text);
  return m && { title: m[1], prompt: m[2].split(/\n\nNo one is watching this run|\nCheck whether this is true now: /)[0].trim() };
}

/** How a step shows: one still "running" waits for the user, is under way, or was cut off when its reply ended. */
export const stepState = (s: Step, last: boolean, live: boolean, waiting: boolean): Step["status"] | "waiting" =>
  s.status !== "running" ? s.status : waiting && last ? "waiting" : live ? "running" : "error";

/** What a new repeat is told to Gork as, from the New repeat window: "Set up a repeat, on weekdays at 08:00: …". */
export type RepeatKind = "run" | "watch" | "remind";
export function repeatAsk(kind: RepeatKind, when: string, what: string): string {
  const w = when && ` ${when}`;
  const how = kind === "run" ? (when ? `,${w}` : "") : kind === "watch" ? `. Check quietly${w}, and tell me only when this happens` : ` that reminds me${w}`;
  return `Set up a repeat${how}: ${what.trim()}`;
}
