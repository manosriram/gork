import { expect, test } from "bun:test";
import { sse } from "./api";
import type { Job, ShellCard } from "./types";
import { about, askParts, atWord, day, groupJobs, repeatAsk, runAsk, runLine, runsNote, utc, weave } from "./util";

const now = new Date(2026, 11, 29, 15);
const job = (id: number, state: Job["state"], ago: number) => ({ id, state, last_at: new Date(now.getTime() - ago * 86_400_000).toISOString().slice(0, 19).replace("T", " ") }) as Job;

test("jobs are listed by what they need, then by day", () => {
  const g = groupJobs([job(1, "done", 0), job(2, "waiting", 9), job(3, "working", 0), job(4, "failed", 1), job(5, "done", 5)], now);
  expect(g.map((x) => [x.name, x.jobs.map((j) => j.id)])).toEqual([["Needs you", [2]], ["Working", [3]], ["Done today", [1]], ["Yesterday", [4]], ["Earlier", [5]]]);
  expect(groupJobs([], now)).toEqual([]);
});

test("days read as words", () => {
  const at = (n: number) => day(new Date(now.getTime() + n * 86_400_000), now);
  expect([at(0), at(-1), at(1)]).toEqual(["Today", "Yesterday", "Tomorrow"]);
  const eve = new Date(2026, 11, 30, 16); // a weekday next year is just the weekday; a date there says its year
  expect(day(new Date(2027, 0, 5, 12), eve)).toBe(new Date(2027, 0, 5).toLocaleDateString(undefined, { weekday: "long" }));
  expect(day(new Date(2027, 0, 30, 12), eve)).toContain("2027");
  expect(utc("2026-12-29 10:00:00").toISOString()).toBe("2026-12-29T10:00:00.000Z");
});

test("an approval's text becomes a heading and rows", () => {
  expect(askParts({ kind: "payment", reason: "This spends money", command: "Pay ₹640 to Swiggy\nCard: Visa (visa ••4021)\nOn: https://x.y/z" })).toEqual({ title: "Pay ₹640 to Swiggy", rows: [["Card", "Visa (visa ••4021)"], ["On", "https://x.y/z"]], rest: "" });
  expect(askParts({ kind: "email", reason: "Send email to a@b.c", command: "From: me@x.y\nTo: a@b.c\nSubject: Hi\n\nHello: there" })).toEqual({ title: "Send email to a@b.c", rows: [["From", "me@x.y"], ["To", "a@b.c"], ["Subject", "Hi"]], rest: "Hello: there" });
  expect(askParts({ reason: "Restart Jellyfin", command: "sudo systemctl restart jellyfin" })).toEqual({ title: "Restart Jellyfin", rows: [], rest: "sudo systemctl restart jellyfin" });
  expect(askParts({ kind: "phone", reason: "Send a text from your phone", command: "Text Priya: “hi”" }).title).toBe("Send a text from your phone");
});

test("cards sit where they happened in the reply", () => {
  const c = (id: string, at?: number) => ({ id, at }) as ShellCard;
  expect(weave("One. Two.", [c("b"), c("a", 4)])).toEqual([{ text: "One." }, { card: c("a", 4) }, { text: " Two." }, { card: c("b") }]);
  expect(weave("", [c("a", 0)])).toEqual([{ card: c("a", 0) }]);
});

test("runs are summed up in a line", () => {
  expect(runsNote({ recent: ["done", "failed", "done"] })).toBe("1 failed of last 3");
  expect(runsNote({ condition: "x", recent: ["quiet", "done"] })).toBe("Told you once");
  expect(runsNote({ condition: "x", recent: ["quiet"] })).toBe("Quiet so far");
  expect(runsNote({ recent: [] })).toBe("Hasn't run yet");
});

test("@ picks a skill only at a word's start", () => {
  expect(atWord("ask @ho", 7)).toEqual({ from: 4, word: "ho" });
  expect(atWord("me@home", 7)).toBeNull();
  expect(atWord("@", 1)).toEqual({ from: 0, word: "" });
});

test("events split over chunks arrive whole, and pings are skipped", () => {
  const got: any[] = [];
  const feed = sse((e) => got.push(e));
  for (const c of [': ping\n\nda', 'ta: {"a":', '1}\n\ndata: {"b":2}\n', "\n"]) feed(c);
  expect(got).toEqual([{ a: 1 }, { b: 2 }]);
});

test("a skill without a line of its own is described by its instructions", () => {
  expect(about({ use_for: "Bills", persona: "x" })).toBe("Bills");
  expect(about({ use_for: "", persona: "You are Homelab. You look after the user's home server: anything about it is yours." })).toBe("Looks after your home server");
  expect(about({ use_for: "", persona: "# Trips\n- Prefer mornings" })).toBe("- Prefer mornings");
  expect(about({ use_for: "", persona: "You are Mail." })).toBe("");
});

test("a repeat's run shows its own words, not the server's instructions", () => {
  expect(runAsk('Scheduled task "Digest":\nSum up my inbox\n\nNo one is watching this run, and you have')).toEqual({ title: "Digest", prompt: "Sum up my inbox" });
  expect(runAsk('Watch task "Disk": df on /\nCheck whether this is true now: over 85%\nThis is the first check.')).toEqual({ title: "Disk", prompt: "df on /" });
  expect(runAsk("Scheduled task lists are long")).toBeNull();
});

test("a new repeat is asked for in a sentence", () => {
  expect(repeatAsk("run", "on weekdays at 08:00", " tell me the news ")).toBe("Set up a repeat, on weekdays at 08:00: tell me the news");
  expect(repeatAsk("run", "", "on the 1st, pay rent")).toBe("Set up a repeat: on the 1st, pay rent");
  expect(repeatAsk("watch", "every 15 minutes", "the disk fills up")).toBe("Set up a repeat. Check quietly every 15 minutes, and tell me only when this happens: the disk fills up");
  expect(repeatAsk("remind", "every day at 21:00", "take out the bins")).toBe("Set up a repeat that reminds me every day at 21:00: take out the bins");
});

test("how a run went is said in one line", () => {
  expect(runLine({ status: "ok", quiet: 1, summary: "Not yet: the fullest disk is at 72%" })).toBe("Nothing new. The fullest disk is at 72%");
  expect(runLine({ status: "ok", quiet: 0, summary: "Yes: tank is at 91%" })).toBe("Yes: tank is at 91%");
  expect(runLine({ status: "error", quiet: 1, summary: "The Mail skill is turned off, so this didn't run." })).toBe("The Mail skill is turned off, so this didn't run.");
  expect(runLine({ status: "ok", quiet: 0, summary: "3 backups fine\nand more" })).toBe("3 backups fine");
});
