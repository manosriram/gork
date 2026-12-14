import { afterEach, expect, test } from "bun:test";
import { backrestHttp, runBackups } from "./backups";

const real = backrestHttp.fetch;
afterEach(() => (backrestHttp.fetch = real));
const H = 3_600_000, now = Date.UTC(2026, 11, 15, 12);

function fake(dash: unknown, ops: unknown[] = []) {
  const seen: string[] = [];
  backrestHttp.fetch = async (url: string, init?: RequestInit) => {
    seen.push(url.split("/").pop()!);
    const body = url.endsWith("GetSummaryDashboard") ? dash : url.endsWith("GetOperations") ? { operations: ops } : null;
    return body ? new Response(JSON.stringify(body)) : new Response("no", { status: 404 });
  };
  return seen;
}

test("backups: reports each plan, flags a failed last run with its reason, never reads the config", async () => {
  const seen = fake({
    planSummaries: [
      { id: "daily", backupsSuccessLast30days: "28", backupsFailed30days: "2", bytesAddedAvg: "985043689", nextBackupTimeMs: String(now + 20 * H),
        recentBackups: { flowId: ["9", "8"], timestampMs: [String(now - 4 * H), String(now - 28 * H)], durationMs: ["117980", "600000"], status: ["STATUS_ERROR", "STATUS_SUCCESS"] } },
      { id: "old-plan" },
    ],
  }, [{ status: "STATUS_SUCCESS", displayMessage: "hook ok" }, { status: "STATUS_ERROR", displayMessage: "ssh: Could not resolve hostname\n AWS_SECRET_ACCESS_KEY=abc123 oops" }]);
  const r = await runBackups(now);
  expect(r).toStartWith("Needs attention: daily's last run failed.");
  expect(r).toContain("FAILED, took 2 min; adds about 985 MB a run");
  expect(r).toContain("Last 30 days: 28 worked, 2 failed.");
  expect(r).toContain("Could not resolve hostname");
  expect(r).not.toContain("abc123");
  expect(r).toContain("- old-plan: not scheduled, never run.");
  expect(seen).toEqual(["GetSummaryDashboard", "GetOperations"]);
});

test("backups: all good, overdue, and unreachable", async () => {
  const plan = (next: number) => ({ planSummaries: [{ id: "daily", backupsSuccessLast30days: "30", nextBackupTimeMs: String(next), recentBackups: { flowId: ["1"], timestampMs: [String(now - 4 * H)], durationMs: ["5000"], status: ["STATUS_SUCCESS"] } }] });
  fake(plan(now + 20 * H));
  expect(await runBackups(now)).toStartWith("All scheduled backups are on track.");
  fake(plan(now - 5 * H));
  expect(await runBackups(now)).toStartWith("Needs attention: daily is overdue.");
  backrestHttp.fetch = async () => new Response("", { status: 401 });
  expect(await runBackups(now)).toContain("backrest-user and backrest-pass");
});
