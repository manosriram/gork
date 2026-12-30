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

// ---- Finding, waiting, typing slowly, tabs, dialogs, downloads, uploads, diffs, looking ----

const PAGES: Record<string, string> = {
  "/long": `<title>Long</title><ul>${Array.from({ length: 2500 }, (_, i) => `<li>Show number ${i}</li>`).join("")}<li><button>Golden ticket</button></li></ul>`,
  "/grow": `<title>Grow</title><h1>List</h1>${Array.from({ length: 60 }, (_, i) => `<p>Row ${i}</p>`).join("")}<button onclick="const p=document.createElement('p');p.textContent='Added row';document.body.append(p)">Add</button>`,
  "/search": `<title>Search</title><p id=s>Searching flights…</p><script>setTimeout(()=>{document.querySelector('#s').textContent='3 flights found'},700)</script>`,
  "/auto": `<title>Auto</title><input id=c aria-label=City><ul id=l></ul><script>document.querySelector('#c').addEventListener('keydown',()=>setTimeout(()=>{document.querySelector('#l').innerHTML='<li>Suggestion: '+document.querySelector('#c').value+'</li>'},0))</script>`,
  "/tabs": `<title>First</title><a href="/second" target="_blank">Open second</a>`,
  "/second": `<title>Second</title><p>Second tab</p>`,
  "/dialog": `<title>Dialog</title><button onclick="document.querySelector('#o').textContent=confirm('Tidy everything?')?'tidied':'kept'">Tidy up</button><p id=o>untouched</p>`,
  "/dl": `<title>Download</title><a href="/ticket.pdf" download>Get ticket</a>`,
  "/upload": `<title>Upload</title><label>ID proof <input type=file id=f onchange="document.querySelector('#o').textContent='Got '+this.files[0].name"></label><p id=o>none</p>`,
};
let site: ReturnType<typeof Bun.serve>;
let data = "", prevData: string | undefined;
beforeAll(() => {
  prevData = process.env.GORK_DATA;
  process.env.GORK_DATA = data = mkdtempSync(join(tmpdir(), "gork-bdata-"));
  site = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch: (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/ticket.pdf") return new Response("%PDF-1.4 ticket", { headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="ticket.pdf"' } });
      return new Response(PAGES[path] ?? "nope", { headers: { "content-type": "text/html" } });
    },
  });
});
afterAll(() => {
  site.stop(true);
  process.env.GORK_DATA = prevData;
  rmSync(data, { recursive: true, force: true });
});
let c = 200; // each test its own chat, so its own tab
const on = (id: number) => (name: string, args: object = {}, b = bot(true)) => runBrowserTool(b, { id: `x${++n}`, name, arguments: JSON.stringify(args) }, id, () => {}, () => {});

test("browser_find reaches past where the snapshot is cut off", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}long` });
  expect(open.result).toContain("use browser_find");
  expect(open.result).not.toContain("Golden ticket");
  const found = await t("browser_find", { text: "golden ticket" });
  expect(found.result).toMatch(/^1 match:/);
  expect(found.result).toMatch(/button "Golden ticket" \[ref=e\d+\]/);
  expect(found.result).toContain("Show number 2499"); // the lines around it
  expect((await t("browser_find", { role: "button" })).result).toContain("Golden ticket");
  expect((await t("browser_find", { text: "nowhere to be seen" })).result).toContain("Nothing on the page matches");
}, 60_000);

test("after an action only what changed comes back; browser_read gives the whole page", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}grow` });
  const click = await t("browser_click", { ref: refOf(open.result, 'button "Add"'), element: "Add" });
  expect(click.result).toContain("Only what changed");
  expect(click.result).toMatch(/\+ +- paragraph \[ref=e\d+\]: Added row/);
  expect(click.result).not.toContain("Row 30");
  expect(click.result).toContain("URL: "); // the header always comes along
  expect((await t("browser_read")).result).toContain("Row 30");
}, 60_000);

test("browser_wait waits for a search to finish, and says so when it times out", async () => {
  const t = on(++c);
  await t("browser_open", { url: `${site.url.href}search` });
  const ok = await t("browser_wait", { text: "flights found" });
  expect(ok.result).toContain("Done waiting");
  expect(ok.result).toContain("3 flights found");
  const late = await t("browser_wait", { text: "never shows", seconds: 1 });
  expect(late.result).toContain("didn't happen");
}, 60_000);

test("typing slowly sets off the key handlers autocomplete fields wait for", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}auto` });
  const city = refOf(open.result, 'textbox "City"');
  expect((await t("browser_type", { ref: city, element: "City", text: "Pune" })).result).not.toContain("Suggestion: Pune");
  expect((await t("browser_type", { ref: city, element: "City", text: "Pune", slowly: true })).result).toContain("Suggestion: Pune");
}, 60_000);

test("a link that opens a tab is tracked: listed, switched and closed", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}tabs` });
  const click = await t("browser_click", { ref: refOf(open.result, 'link "Open second"'), element: "Open second" });
  expect(click.result).toContain("A new tab opened");
  expect(click.result).toContain("Title: Second");
  expect(click.result).toContain("Tab 2 of 2");
  const list = (await t("browser_tabs", { action: "list" })).result;
  expect(list).toContain("1. First");
  expect(list).toContain("2. Second · ");
  expect(list).toContain("(active)");
  expect((await t("browser_tabs", { action: "switch", tab: 1 })).result).toContain("Title: First");
  expect((await t("browser_tabs", { action: "close", tab: 2 })).result).toContain("Title: First");
  expect((await t("browser_tabs", { action: "switch", tab: 2 })).result).toMatch(/^Error: no tab 2/);
}, 60_000);

test("a confirm is dismissed unless its step passed the gate, and the model is told", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}dialog` });
  const ref = refOf(open.result, 'button "Tidy up"');
  const no = await t("browser_click", { ref, element: "Tidy up" });
  expect(no.result).toContain("confirm dialog: “Tidy everything?”. It was dismissed");
  expect(no.result).toContain("kept");
  const yes = await t("browser_click", { ref, element: "Tidy up", consequential: true }); // Auto mode: the gate lets it through
  expect(yes.result).toContain("It was accepted");
  expect(yes.result).toContain("tidied");
}, 60_000);

test("a download is saved to the files folder and shows under the reply", async () => {
  const t = on(++c);
  const open = await t("browser_open", { url: `${site.url.href}dl` });
  const r = await t("browser_click", { ref: refOf(open.result, 'link "Get ticket"'), element: "Get ticket" });
  expect(r.files).toHaveLength(1);
  expect(r.files![0]).toMatchObject({ name: "ticket.pdf", size: 15 });
  expect(r.result).toContain(`Downloaded ticket.pdf: [ticket.pdf](${r.files![0].url})`);
}, 60_000);

test("browser_upload attaches a file the user sent, and refuses links that aren't there", async () => {
  const t = on(++c);
  const { saveUpload } = await import("./phone");
  const ref = (saveUpload("passport.txt", new TextEncoder().encode("ID"), "text/plain") as { url: string }).url;
  const open = await t("browser_open", { url: `${site.url.href}upload` });
  const field = refOf(open.result, 'button "ID proof"');
  expect((await t("browser_upload", { ref: field, element: "ID proof", files: ["/api/files/nope.txt"] })).result).toMatch(/^Error: no file/);
  const r = await t("browser_upload", { ref: field, element: "ID proof", files: [ref] });
  expect(r.result).toContain("Attached passport.txt");
  expect(r.result).toContain("Got ");
  expect(r.result).toContain("passport.txt");
}, 60_000);

test("browser_look returns the tab as a picture", async () => {
  const t = on(++c);
  await t("browser_open", { url: `${site.url.href}second` });
  const r = await t("browser_look");
  expect(r.image).toMatch(/^data:image\/jpeg;base64,/);
  expect(r.image!.length).toBeGreaterThan(1000);
}, 60_000);
