import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserConfig, browserFresh, browserInput, browserShot, browserTabs, closeBrowser, runBrowserTool, BOT_WALL } from "./browser";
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

test("the user's clicks and typing in the live view reach the bot's tab", async () => {
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`<title>in</title><input id=q style="position:fixed;left:0;top:0;width:1280px;height:860px">`, { headers: { "content-type": "text/html" } }) });
  try {
    await runBrowserTool(bot(), { id: "o", name: "browser_open", arguments: JSON.stringify({ url: srv.url.href }) }, 77, () => {}, () => {});
    expect(await browserInput(77, { type: "click", x: 0.5, y: 0.5 })).toBeNull();
    expect(await browserInput(77, { type: "type", text: "hello" })).toBeNull();
    expect(await browserInput(77, { type: "key", key: "Backspace" })).toBeNull();
    expect(await browserInput(77, { type: "key", key: "rm -rf" })).toBe("Unknown key");
    expect(await browserInput(999, { type: "type", text: "x" })).toBe("No browser for this conversation");
    const r = await runBrowserTool(bot(), { id: "r", name: "browser_read", arguments: "{}" }, 77, () => {}, () => {});
    expect(r.result).toContain("hell");
    expect(r.result).not.toContain("hello");
    expect((await browserFresh(77))?.jpeg.length).toBeGreaterThan(0);
    expect((await browserTabs())[0]).toMatchObject({ conversation_id: 77, title: "in" }); // used last, so first
  } finally {
    srv.stop(true);
  }
});

test("a click under a transparent overlay still reaches the element", async () => {
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`<title>cover</title><button id=b onclick="document.title='clicked'">Search</button><div style="position:fixed;inset:0;background:transparent"></div>`, { headers: { "content-type": "text/html" } }) });
  try {
    const open = await runBrowserTool(bot(), { id: "o", name: "browser_open", arguments: JSON.stringify({ url: srv.url.href }) }, 78, () => {}, () => {});
    const ref = open.result.match(/button "Search" \[ref=(\w+)\]/)![1];
    const r = await runBrowserTool(bot(), { id: "c", name: "browser_click", arguments: JSON.stringify({ ref, element: "Search button" }) }, 78, () => {}, () => {});
    expect(r.result).toContain("Clicked Search button directly");
    expect(r.result).toContain("Title: clicked");
  } finally {
    srv.stop(true);
  }
}, 20_000);

test("a popup over the element is reported, not clicked through", async () => {
  const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`<title>popup</title><button onclick="document.title='clicked'">Add</button><div class=overlay style="position:fixed;inset:0;background:#0008"><p>Items already in cart. Replace cart?</p><button>Yes, start afresh</button></div>`, { headers: { "content-type": "text/html" } }) });
  try {
    const open = await runBrowserTool(bot(), { id: "o", name: "browser_open", arguments: JSON.stringify({ url: srv.url.href }) }, 79, () => {}, () => {});
    const ref = open.result.match(/button "Add" \[ref=(\w+)\]/)![1];
    const r = await runBrowserTool(bot(), { id: "c", name: "browser_click", arguments: JSON.stringify({ ref, element: "Add button" }) }, 79, () => {}, () => {});
    expect(r.result).toContain("a popup is open over it");
    expect(r.result).toContain("Replace cart?");
    const after = await runBrowserTool(bot(), { id: "r", name: "browser_read", arguments: "{}" }, 79, () => {}, () => {});
    expect(after.result).toContain("Title: popup"); // the button behind was not pressed
  } finally {
    srv.stop(true);
  }
}, 20_000);
