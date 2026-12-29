import type { Tool } from "./types";
import { secrets } from "./secrets";

/** Backrest (restic's web UI) on the homelab: a read-only backup report for Gork.
 *  Only the dashboard summary and failed runs are read, never GetConfig: that returns the repo passwords and keys. */
export const backupsTool: Tool = {
  type: "function",
  function: {
    name: "backups",
    description: "Check the homelab's backups (Backrest/restic): each plan's last run, whether it worked, how much it added, the next scheduled run, failures in the last 30 days and why the latest one failed. Read-only. Use for 'are my backups ok?', 'when did the last backup run?'.",
    parameters: { type: "object", properties: {} },
  },
};

/** Swapped in tests. */
export const backrestHttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }) };

async function backrest(): Promise<{ url: string; auth?: string }> {
  const url = (process.env.GORK_BACKREST_URL ?? (await secrets.get("backrest-url").catch(() => null)) ?? "http://127.0.0.1:9898").replace(/\/+$/, "");
  const user = process.env.GORK_BACKREST_USER ?? (await secrets.get("backrest-user").catch(() => null));
  const pass = process.env.GORK_BACKREST_PASS ?? (await secrets.get("backrest-pass").catch(() => null));
  return { url, auth: user && pass ? "Basic " + Buffer.from(`${user}:${pass}`).toString("base64") : undefined };
}

async function call(cfg: { url: string; auth?: string }, method: string, body: unknown): Promise<any> {
  const res = await backrestHttp.fetch(`${cfg.url}/v1.Backrest/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cfg.auth ? { Authorization: cfg.auth } : {}) },
    body: JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403) throw new Error("Backrest asked for a login. Add its username and password to gorkd's secrets as backrest-user and backrest-pass.");
  if (!res.ok) throw new Error(`Backrest answered ${res.status}`);
  return res.json();
}

const WORDS: Record<string, string> = { STATUS_SUCCESS: "worked", STATUS_ERROR: "FAILED", STATUS_WARNING: "finished with warnings", STATUS_INPROGRESS: "running now", STATUS_PENDING: "waiting to start", STATUS_USER_CANCELLED: "cancelled", STATUS_SYSTEM_CANCELLED: "cancelled by the system" };
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function ago(ms: number, now: number) {
  const h = Math.round(Math.abs(now - ms) / 3_600_000);
  const s = h < 1 ? "under an hour" : h < 48 ? `${h}h` : `${Math.round(h / 24)} days`;
  return ms <= now ? `${s} ago` : `in ${s}`;
}
const size = (b: number) => (b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.round(b / 1e3)} KB`);
const mins = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)} min`);
/** A failed run's message, short, with anything that looks like a credential masked. */
const clean = (s: string) => s.replace(/\b([A-Z0-9_]*(KEY|SECRET|PASSWORD|TOKEN)[A-Z0-9_]*)=\S+/gi, "$1=…").replace(/\s+/g, " ").trim().slice(0, 500);

export async function runBackups(now = Date.now()): Promise<string> {
  const cfg = await backrest();
  let dash: any;
  try {
    dash = await call(cfg, "GetSummaryDashboard", {});
  } catch (e) {
    return `Error: couldn't reach Backrest at ${cfg.url}: ${(e as Error).message}`;
  }
  const plans: any[] = dash.planSummaries ?? [];
  if (!plans.length) return "Backrest has no backup plans.";
  const out: string[] = [];
  const problems: string[] = [];
  for (const p of plans) {
    const rb = p.recentBackups ?? {};
    const ts: number[] = (rb.timestampMs ?? []).map(Number);
    const next = Number(p.nextBackupTimeMs ?? 0);
    const ok = Number(p.backupsSuccessLast30days ?? 0), failed = Number(p.backupsFailed30days ?? 0);
    if (!ts.length && !next) {
      out.push(`- ${p.id}: not scheduled, never run.`);
      continue;
    }
    const lines = [`- ${p.id}:`];
    if (ts.length) {
      const status = rb.status?.[0] ?? "";
      lines.push(`  Last run: ${when(ts[0])} (${ago(ts[0], now)}), ${WORDS[status] ?? status}, took ${mins(Number(rb.durationMs?.[0] ?? 0))}${p.bytesAddedAvg ? `; adds about ${size(Number(p.bytesAddedAvg))} a run` : ""}.`);
      if (status === "STATUS_ERROR") problems.push(`${p.id}'s last run failed`);
    }
    if (next) {
      lines.push(`  Next run: ${when(next)} (${ago(next, now)}).`);
      if (next < now - 3_600_000) problems.push(`${p.id} is overdue`);
    } else lines.push("  Not scheduled.");
    lines.push(`  Last 30 days: ${ok} worked, ${failed} failed.`);
    // Why the latest failure happened (only the failed steps' messages).
    const i = (rb.status ?? []).indexOf("STATUS_ERROR");
    if (i >= 0 && rb.flowId?.[i]) {
      try {
        const ops: any[] = (await call(cfg, "GetOperations", { selector: { flowId: String(rb.flowId[i]) } })).operations ?? [];
        const why = ops.filter((o) => o.status === "STATUS_ERROR" && o.displayMessage).map((o) => clean(String(o.displayMessage)))[0];
        lines.push(`  Latest failure: ${when(ts[i])}${why ? `: ${why}` : ""}`);
      } catch {
        lines.push(`  Latest failure: ${when(ts[i])}.`);
      }
    }
    out.push(lines.join("\n"));
  }
  return [problems.length ? `Needs attention: ${problems.join("; ")}.` : "All scheduled backups are on track.", ...out].join("\n");
}
