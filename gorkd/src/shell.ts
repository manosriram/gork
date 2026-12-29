import { hostname } from "node:os";
import type { Bot, Db } from "./db";
import type { Tool, ToolCall } from "./types";
import { events } from "./tasks";
import { secrets } from "./secrets";

/** Shown in chat for each command a bot runs (or asks to run). */
export type ShellCard = {
  id: string;
  kind?: "email" | "calendar" | "browser" | "handoff" | "phone" | "payment" | "bots" | "skill" | "question" | "files"; // an email/calendar/browser action instead of a command; `command` holds its summary
  options?: string[]; // question: the choices the user picks from
  allow_other?: boolean; // question: the user may write their own answer
  command: string;
  reason: string;
  status: "pending" | "running" | "done" | "denied" | "stopped";
  approval?: string; // approval id while pending
  exit_code?: number | null;
  output?: string;
  at?: number; // offset in the reply's text where the call happened (UTF-16, like JS strings)
  draft?: object; // skill: the skill as it would be saved, for the app's Edit
  interrupted?: boolean; // Gork restarted while this waited for the user
  pay_url?: string; // payment: a upi:// link to pay, shown as a QR while the card is running
};
export type Approval = {
  id: string;
  bot_id: string;
  bot_name: string;
  command: string;
  reason: string;
  kind?: ShellCard["kind"];
  options?: string[];
  allow_other?: boolean;
  conversation_id: number;
  created_at: number;
  revived?: boolean; // a question from before a restart: its answer starts a new reply
};

// ---- Which commands may run without asking ----

/** Commands that only read. Each maps to a check on its arguments (true = fine). */
const none = () => true;
const firstIn = (...ok: string[]) => (a: string[]) => ok.includes(a[0] ?? "");
const READ_ONLY: Record<string, (args: string[]) => boolean> = {
  ...Object.fromEntries(
    ("df du ps uptime uname sw_vers hostname whoami id date cal pwd echo ls cat head tail wc grep egrep fgrep rg which file stat " +
      "vm_stat memory_pressure system_profiler ioreg lsof netstat ss top free nproc lscpu lsblk iostat pgrep sort uniq cut tr jq " +
      "column nl dig host nslookup sensors")
      .split(" ")
      .map((c) => [c, none]),
  ),
  find: (a) => !a.some((x) => /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(x)),
  git: (a) =>
    ["status", "log", "diff", "show", "rev-parse", "shortlog", "describe", "blame", "ls-files"].includes(a[0] ?? "") ||
    (a[0] === "branch" && a.slice(1).every((x) => ["-a", "-r", "-v", "-vv", "--list", "--all"].includes(x))) ||
    (a[0] === "remote" && a.slice(1).every((x) => x === "-v")),
  sysctl: (a) => !a.some((x) => x === "-w" || x.includes("=")),
  pmset: (a) => a[0] === "-g",
  ping: (a) => a.includes("-c"),
  ifconfig: (a) => a.every((x) => x === "-a" || x === "-l") || (a.length === 1 && /^[a-z]+\d+$/.test(a[0])),
  journalctl: (a) => !a.some((x) => /^--(vacuum|rotate|flush)/.test(x)),
  log: firstIn("show", "stats"),
  docker: firstIn("ps", "images", "stats", "logs", "inspect", "version", "info"),
  brew: firstIn("list", "outdated", "info", "config", "leaves", "deps", "search", "--version"),
  launchctl: firstIn("list", "print"),
  diskutil: firstIn("list", "info"),
  tailscale: firstIn("status", "ip", "netcheck"),
  systemctl: firstIn("status", "list-units", "is-active", "show"),
};
// Reading these could hand keys or passwords to the model, so they always need a yes.
const SECRET_PATHS = /\.ssh|\.gnupg|\.aws|\.gork|Keychains|\.netrc|\.env\b|id_rsa|id_ed25519|credentials|\.config\/gh|\.kube|\.docker\/config/i;

/** True when a command (pipes allowed) only reads. Anything unsure is false and gets an approval card. */
export function isReadOnly(cmd: string, viaSsh = false): boolean {
  if (/[;&><`$\n\r()\\]/.test(cmd) || SECRET_PATHS.test(cmd)) return false;
  return cmd.split("|").every((seg) => {
    const [name, ...args] = seg.trim().split(/\s+/);
    if (!name) return false;
    if (name === "ssh" && !viaSsh) {
      // ssh <host> <read-only command>; any ssh option needs a yes.
      const [host, ...rest] = args;
      return !!host && !host.startsWith("-") && rest.length > 0 && isReadOnly(rest.join(" ").replace(/['"]/g, ""), true);
    }
    return READ_ONLY[name]?.(args) ?? false;
  });
}

// su and doas want a password typed in and would hang; root goes through "sudo -n".
const blocked = (cmd: string) => (/(^|[\s;&|(`])(su|doas)(\s|$)/.test(cmd) ? 'Commands can\'t use su or doas. Use "sudo -n <command>" instead.' : null);

// ---- Running ----

const OUTPUT_CAP = 12_000;
export const MAX_TIMEOUT = 600;

const cap = (s: string) => (s.length <= OUTPUT_CAP ? s : `${s.slice(0, OUTPUT_CAP / 2)}\n… (${s.length - OUTPUT_CAP} characters cut) …\n${s.slice(-OUTPUT_CAP / 2)}`);

/** Runs a command as the user, in their home folder, with no stdin. Kills its whole process group at the timeout. */
export async function runShell(cmd: string, timeoutSec = 60, signal?: AbortSignal): Promise<{ exit_code: number | null; output: string }> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GORK_"))); // no Gork secrets
  const p = Bun.spawn(["/bin/sh", "-c", cmd], {
    cwd: process.env.HOME,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: true, // own process group, so the timeout kills pipes and children too
  });
  let timedOut = false;
  const kill = () => {
    try {
      process.kill(-p.pid, "SIGKILL");
    } catch {}
  };
  const timer = setTimeout(() => ((timedOut = true), kill()), timeoutSec * 1000);
  signal?.addEventListener("abort", kill);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited;
  clearTimeout(timer);
  signal?.removeEventListener("abort", kill);
  let output = out + (err ? (out ? "\n" : "") + err : "");
  if (timedOut) output += `\n(stopped after ${timeoutSec}s)`;
  return { exit_code: timedOut ? null : p.exitCode, output: cap(output.trim()) };
}

// ---- Approvals: a bot waits here until the user answers in the app ----

// They wait in memory, with a copy in the database so a restart can say what was left hanging (see restore).
const APPROVAL_TTL = 60 * 60 * 1000;
const pending = new Map<string, { approval: Approval; resolve: (ok: boolean, choice?: string) => void }>();
/** Conversation id → its reply in progress, so Stop (in the app or from a bot) can abort it. */
export const running = new Map<number, AbortController>();
/** Chats of scheduled task runs (and the bots they hand work to). No one is there to answer, so nothing waits:
 *  every OK is a yes, and what only the user can do (a choice, a captcha) is a no the bot works around. */
export const unattended = new Set<number>();

let store: Db | undefined;

export const approvals = {
  /** At startup. The replies that were waiting are gone. A question can still be answered: the answer becomes a message.
   *  A yes/no can't (its command, page or payment is gone), so its chat says it was interrupted. */
  restore(db: Db) {
    store = db;
    const cards = new Map<number, ShellCard[]>();
    for (const a of db.savedApprovals() as Approval[]) {
      if (!db.conversation(a.conversation_id)) db.dropApproval(a.id);
      else if (a.kind === "question") pending.set(a.id, { approval: { ...a, revived: true }, resolve: () => {} });
      else {
        const chat = db.chatRoot(a.conversation_id);
        cards.set(chat, [...(cards.get(chat) ?? []), { id: a.id, kind: a.kind, command: a.command, reason: a.reason, status: "stopped", interrupted: true, output: "Interrupted: Gork restarted before you answered, so this didn't run.", at: 0 }]);
        db.dropApproval(a.id);
      }
    }
    for (const [chat, shell] of cards) db.addMessage(chat, "assistant", "", { shell, stopped: true });
  },
  /** The user wrote something else in the chat: its questions from before a restart go. */
  dropRevived(conversationId: number) {
    for (const p of [...pending.values()]) if (p.approval.revived && (store?.chatRoot(p.approval.conversation_id) ?? p.approval.conversation_id) === conversationId) approvals.answer(p.approval.id, false);
  },
  list: () => [...pending.values()].map((p) => p.approval),
  request(a: Omit<Approval, "id" | "created_at">): { approval: Approval; answer: Promise<boolean> } {
    const { approval, reply } = approvals.ask(a);
    return { approval, answer: reply.then((r) => r !== null) };
  },
  /** Like request, but resolves with what the user picked or wrote ("" for a plain yes), or null for no/skip/expired. */
  ask(a: Omit<Approval, "id" | "created_at">): { approval: Approval; reply: Promise<string | null> } {
    const approval = { ...a, id: crypto.randomUUID(), created_at: Date.now() };
    if (unattended.has(a.conversation_id)) return { approval, reply: Promise.resolve(a.kind === "question" || a.kind === "handoff" ? null : "") };
    const reply = new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => approvals.answer(approval.id, false), APPROVAL_TTL);
      pending.set(approval.id, { approval, resolve: (ok, choice) => (clearTimeout(timer), resolve(ok ? (choice ?? "") : null)) });
    });
    const chat = store?.conversation(a.conversation_id);
    if (chat && !chat.incognito) store!.saveApproval(approval.id, approval);
    events.emit({ type: "approval", approval });
    return { approval, reply };
  },
  get: (id: string) => pending.get(id)?.approval,
  /** Returns false when there's no such pending approval (already answered or expired). */
  /** Says no to everything waiting in this conversation (the user stopped the reply). */
  cancel(conversationId: number) {
    for (const p of [...pending.values()]) if (p.approval.conversation_id === conversationId) approvals.answer(p.approval.id, false);
  },
  /** Auto mode was just turned on: OK the bot's waiting commands it wouldn't have asked about (not key files, emails or payments). */
  autoApprove(botId: string) {
    for (const p of [...pending.values()]) if (p.approval.bot_id === botId && !p.approval.kind && !SECRET_PATHS.test(p.approval.command)) approvals.answer(p.approval.id, true);
  },
  answer(id: string, ok: boolean, choice?: string) {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id);
    store?.dropApproval(id);
    p.resolve(ok, choice);
    events.emit({ type: "approval_done", id, approved: ok });
    return true;
  },
};

/** Shows the card as pending until the user answers; returns their answer. */
export async function askApproval(bot: Bot, c: ShellCard, conversationId: number, card: (c: ShellCard) => void) {
  const { approval, answer } = approvals.request({ bot_id: bot.id, bot_name: bot.name, command: c.command, reason: c.reason, kind: c.kind, conversation_id: conversationId });
  card({ ...c, status: "pending", approval: approval.id });
  const ok = await answer;
  card(ok ? c : { ...c, status: "denied" });
  return ok;
}

// ---- The tool ----

export const SHELL_GUIDE = `You can run shell commands on the user's machine (where gorkd runs) with the shell tool, and reach other machines on their tailnet with "ssh <host> <command>".
This machine is "${hostname()}" (${process.platform}); no need to check where you are.
Commands that only read (df, ps, top -l 1, vm_stat, ls, cat, git status…) run straight away. Anything that changes something may wait for the user to approve it, so give a clear reason.
Prefer one command that answers the question. When a command needs root, use "sudo -n" (passwordless on hosts set up for it; it fails instead of hanging where it isn't). On macOS, use "top -l 1 | head -n 12" or "vm_stat" for memory, not free.`;

export const shellTool: Tool = {
  type: "function",
  function: {
    name: "shell",
    description: "Run a shell command (/bin/sh) as the user, in their home folder. Returns the exit code and output.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command line" },
        reason: { type: "string", description: "One short sentence the user sees when asked to approve, e.g. \"Free disk space by emptying the Trash\"" },
        timeout_sec: { type: "number", description: `Stop it after this many seconds (default 60, max ${MAX_TIMEOUT})` },
      },
      required: ["command", "reason"],
    },
  },
};

/** Runs a shell tool call, asking for approval when needed. `card` streams the card's state to the chat. */
// One read-only look at this server's health, so "is everything ok?" doesn't take six commands and six approvals.
export const healthTool: Tool = {
  type: "function",
  function: {
    name: "server_health",
    description: "A quick health check of the machine gorkd runs on: which homelab services are up or down (Gatus uptime checks), uptime and load, disk, memory, temperatures, failed services, and Docker containers and k3s pods that aren't running. Read-only.",
    parameters: { type: "object", properties: {} },
  },
};
const HEALTH: [string, string][] = [
  ["Uptime and load", "uptime"],
  ["Disk", "df -h -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs 2>/dev/null"],
  ["Memory", "free -h"],
  ["Temperatures", "sensors 2>/dev/null | grep -E '^(Package id|Tctl|Tdie|Composite|CPU)' | head -6"],
  ["Failed services", "systemctl --failed --no-legend --plain 2>/dev/null"],
  // Hides "Up 3 days" and "Up 3 days (healthy)"; keeps exited, restarting, unhealthy and still-starting ones.
  ["Containers not running or unhealthy", "{ docker ps -a --format '{{.Names}} | {{.Status}}' 2>/dev/null || sudo -n docker ps -a --format '{{.Names}} | {{.Status}}' 2>/dev/null; } | grep -vE ' [|] Up [^(]*$| [|] Up .*[(]healthy[)]$'"],
  ["k3s pods not running", "{ kubectl get pods -A --no-headers 2>/dev/null || sudo -n k3s kubectl get pods -A --no-headers 2>/dev/null; } | awk '$4 != \"Running\" && $4 != \"Completed\"'"],
];
export async function runHealth(): Promise<string> {
  const [parts, services] = await Promise.all([Promise.all(HEALTH.map(async ([title, cmd]) => [title, (await runShell(cmd, 20)).output.trim()] as const)), gatus()]);
  const shown = parts.map(([t, o]) => `${t}:\n${o || (/not running|Failed/.test(t) ? "none" : "(not available)")}`);
  return cap([...(services ? [services] : []), ...shown].join("\n\n"));
}

/** Swapped in tests. */
export const gatusHttp = { fetch: (url: string) => fetch(url, { signal: AbortSignal.timeout(8000) }) };

/** Gatus's uptime checks, when "gatus-url" is set: what's down and since when, what's flaky, and the rest. */
export async function gatus(): Promise<string | null> {
  const url = (process.env.GORK_GATUS_URL ?? (await secrets.get("gatus-url").catch(() => null)))?.replace(/\/+$/, "");
  if (!url) return null;
  const r = await gatusHttp.fetch(`${url}/api/v1/endpoints/statuses`).catch(() => null);
  if (!r?.ok) return `Services (Gatus):\nCan't reach Gatus at ${url}${r ? ` (it answered ${r.status})` : ""}`;
  const list: { name: string; group?: string; results?: { success: boolean; timestamp: string; duration: number; errors?: string[]; conditionResults?: { condition: string; success: boolean }[] }[] }[] = await r.json();
  const down: string[] = [], flaky: string[] = [], up: string[] = [];
  for (const e of list) {
    const rs = e.results ?? [], last = rs.at(-1), name = e.group ? `${e.group}/${e.name}` : e.name;
    if (!last) continue;
    const failed = rs.filter((x) => !x.success).length;
    if (!last.success) {
      let i = rs.length - 1;
      while (i > 0 && !rs[i - 1].success) i--;
      const why = last.errors?.[0] ?? last.conditionResults?.find((c) => !c.success)?.condition ?? "check failed";
      const since = i > 0 ? `since ${new Date(rs[i].timestamp).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : `for all of the last ${rs.length} checks`;
      down.push(`- ${name}: DOWN ${since} (${why})`);
    } else if (failed) flaky.push(`- ${name}: up, but ${failed} of the last ${rs.length} checks failed`);
    else up.push(`${name} (${Math.round(last.duration / 1e6)} ms)`);
  }
  return ["Services (Gatus):", ...down, ...flaky, up.length ? `Up: ${up.join(", ")}` : ""].filter(Boolean).join("\n");
}

export async function runShellTool(bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void, signal?: AbortSignal): Promise<{ result: string; card?: ShellCard }> {
  let args: { command?: unknown; reason?: unknown; timeout_sec?: unknown };
  try {
    args = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const command = typeof args.command === "string" ? args.command.trim() : "";
  if (!command) return { result: "Error: command is required" };
  const no = blocked(command);
  if (no) return { result: `Error: ${no}` };
  const reason = typeof args.reason === "string" ? args.reason.trim().slice(0, 300) : "";
  const timeout = Math.min(MAX_TIMEOUT, Math.max(1, Number(args.timeout_sec) || 60));

  const c: ShellCard = { id: call.id, command, reason, status: "running" };
  // Auto mode skips approvals, except for key files: those would hand secrets to the model.
  const ask = SECRET_PATHS.test(command) || (!bot.auto_mode && (bot.autonomy === "ask" || !isReadOnly(command)));
  if (ask) {
    const { approval, answer } = approvals.request({ bot_id: bot.id, bot_name: bot.name, command, reason, conversation_id: conversationId });
    card({ ...c, status: "pending", approval: approval.id });
    if (!(await answer)) {
      card({ ...c, status: "denied" });
      return { result: "The user did not approve this command, so it didn't run. Don't retry it; say what you would have done.", card: { ...c, status: "denied" } };
    }
    card(c);
  } else card(c);

  if (signal?.aborted) return { result: "Stopped by the user." };
  const { exit_code, output } = await runShell(command, timeout, signal);
  const done: ShellCard = { ...c, status: signal?.aborted ? "stopped" : "done", exit_code, output };
  card(done);
  return { result: `exit code: ${exit_code ?? "timed out"}\n${output || "(no output)"}`, card: done };
}
