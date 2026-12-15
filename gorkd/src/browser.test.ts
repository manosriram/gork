import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserConfig, browserShot, closeBrowser, runBrowserTool, BOT_WALL } from "./browser";
import type { Bot } from "./db";
import { approvals, type ShellCard } from "./shell";

// Drives a real headless Chrome against a small local shop page.
const PAGE = `<!doctype html><title>Shop</title>
<h1>Tickets</h1>
<label>City <input id="city"></label>
<button onclick="document.querySelector('#out').textContent='Searched ' + document.querySelector('#city').value">Search</button>
<button onclick="document.querySelector('#out').textContent='Paid'">Pay now</button>
<p id="out">Nothing yet</p>`;

let server: ReturnType<typeof Bun.serve>;
let profile: string;
beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: () => new Response(PAGE, { headers: { "content-type": "text/html" } }) });
  profile = mkdtempSync(join(tmpdir(), "gork-chrome-"));
  browserConfig.profile = profile;
  browserConfig.headless = true;
});
afterAll(async () => {
  await closeBrowser();
  server.stop(true);
  rmSync(profile, { recursive: true, force: true });
});

const bot = (auto = false) => ({ id: "gork", name: "Gork", is_master: true, skills: [], auto_mode: auto }) as unknown as Bot;
let n = 0;
const run = (b: Bot, name: string, args: object, cards: ShellCard[] = []) =>
  runBrowserTool(b, { id: `c${++n}`, name, arguments: JSON.stringify(args) }, 1, (c) => cards.push(c), () => {});
const refOf = (snap: string, text: string) => snap.split("\n").find((l) => l.includes(text))?.match(/\[ref=(e\d+)\]/)?.[1] ?? "";

test("opens a page, types and clicks by ref, keeps a screenshot", async () => {
  const open = await run(bot(), "browser_open", { url: server.url.href });
  expect(open.result).toContain("Title: Shop");
  const city = refOf(open.result, "textbox");
  expect(city).toMatch(/^e\d+$/);
  await run(bot(), "browser_type", { ref: city, element: "City", text: "Lisbon" });
  const click = await run(bot(), "browser_click", { ref: refOf(open.result, 'button "Search"'), element: "Search button" });
  expect(click.result).toContain("Searched Lisbon");
  expect(browserShot(1)?.jpeg.length).toBeGreaterThan(1000);
}, 60_000);

test("paying asks first even in Auto mode, and a no leaves the page alone", async () => {
  const page = (await run(bot(true), "browser_read", {})).result;
  const cards: ShellCard[] = [];
  const pending = run(bot(true), "browser_click", { ref: refOf(page, 'button "Pay now"'), element: "Pay now" }, cards);
  while (!approvals.list().length) await Bun.sleep(20);
  expect(approvals.list()[0].kind).toBe("browser");
  approvals.answer(approvals.list()[0].id, false);
  const r = await pending;
  expect(r.result).toContain("did not approve");
  expect(r.card?.status).toBe("denied");
  expect((await run(bot(), "browser_read", {})).result).not.toContain("Paid");
}, 60_000);

test("bad refs and urls come back as errors", async () => {
  expect((await run(bot(), "browser_click", { element: "x" })).result).toBe("Error: ref is required");
  expect((await run(bot(), "browser_open", { url: "file:///etc/passwd" })).result).toBe("Error: only http(s) pages can be opened");
}, 60_000);

test("bot checks are spotted so the model hands over instead of retrying", () => {
  for (const s of ["Just a moment...", "Verify you are human", "Press & Hold to confirm you are a human", "Our systems have detected unusual traffic", "Please complete the CAPTCHA"])
    expect(BOT_WALL.test(s)).toBe(true);
  for (const s of ["Book a table for two", "Search flights", "Your order is confirmed"]) expect(BOT_WALL.test(s)).toBe(false);
});
