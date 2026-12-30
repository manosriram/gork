import { existsSync, mkdirSync, statSync } from "node:fs";
import type { Subprocess } from "bun";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Download, type Page } from "playwright-core";
import type { Bot } from "./db";
import type { Tool, ToolCall } from "./types";
import { askApproval as ask, type ShellCard } from "./shell";
import { cardByHandle, handle, hasPayments, openCard } from "./payments";
import type { Db } from "./db";
import { fileAt, type FileRef } from "./phone";
import { newFile } from "./filetools";

// One Chrome with its own profile (logins stick between runs), one tab per conversation.
export const browserConfig = {
  profile: process.env.GORK_BROWSER_PROFILE ?? join(process.env.GORK_DATA ?? join(homedir(), ".gork"), "chrome"),
  // Headless only when asked, or on a Linux box with no screen and no Xvfb to make one. Headless is the loudest bot signal.
  headless: process.env.GORK_BROWSER_HEADLESS === "1",
  noScreen: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
  // Language and time zone the browser reports: they should fit the connection's country. Default: this machine's.
  locale: process.env.GORK_BROWSER_LOCALE ?? (process.env.LANG?.match(/^([a-z]{2})_([A-Z]{2})/)?.slice(1).join("-") || undefined),
  timezoneId: process.env.GORK_BROWSER_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  idleMs: 15 * 60_000,
  /** The server's own port: this browser can't open it, on any address. */
  blockPort: 0,
};

// A screenless Linux box (homelab): run Chrome headed on a virtual screen. The user steps in (a captcha, a login)
// through the app's live view, which clicks and types into the tab (browserInput).
const DISPLAY_NUM = ":99";
let xvfb: Subprocess | undefined;
async function screen(): Promise<string | undefined> {
  if (!browserConfig.noScreen || browserConfig.headless || !Bun.which("Xvfb")) return undefined;
  if (!xvfb || xvfb.exitCode !== null) {
    xvfb = Bun.spawn(["Xvfb", DISPLAY_NUM, "-screen", "0", "1280x900x24", "-nolisten", "tcp"], { stdout: "ignore", stderr: "ignore" });
    // Up in well under a second; one already running on :99 (an earlier server) is fine too.
    for (let i = 0; i < 30 && !existsSync(`/tmp/.X11-unix/X${DISPLAY_NUM.slice(1)}`); i++) await Bun.sleep(100);
  }
  return DISPLAY_NUM;
}
process.on("exit", () => xvfb?.kill());

// Installed browsers to try after Chrome, in order: Helium, Brave, then a system Chromium (Linux).
const BROWSERS = ["/Applications/Helium.app/Contents/MacOS/Helium", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/usr/bin/brave-browser", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];

let ctx: Promise<BrowserContext> | null = null;
let idle: Timer | undefined;
const pages = new Map<number, Page>(); // each conversation's active tab
const tabSets = new Map<number, Page[]>(); // every tab of a conversation, oldest first
const notes = new Map<number, string[]>(); // dialogs and downloads since the last result, told to the model next
const saving = new Map<number, Promise<void>[]>(); // downloads still being written
const fetched = new Map<number, FileRef[]>(); // downloads saved, not yet handed to the turn
const armed = new WeakSet<Page>(); // the step running now passed the gate: a confirm it raises may be accepted
const lastSnap = new WeakMap<Page, string>(); // the last snapshot the model saw, to send only what changed
export type BrowserLive = { conversation_id: number; url: string; title: string; v: number };
const shots = new Map<number, { jpeg: Buffer; live: BrowserLive }>();

function context(): Promise<BrowserContext> {
  ctx ??= (async () => {
    const display = await screen();
    const opts = {
      headless: browserConfig.headless || (browserConfig.noScreen && !display),
      viewport: { width: 1280, height: 860 },
      // Retina: the live view shows the page at 2x, so it stays sharp on a Mac screen. Clicks still use CSS pixels.
      deviceScaleFactor: 2,
      // Playwright's --enable-automation tells every page a script drives it (navigator.webdriver): leave it off.
      ignoreDefaultArgs: ["--enable-automation"],
      args: ["--no-first-run", "--no-default-browser-check", "--disable-blink-features=AutomationControlled", ...(browserConfig.blockPort ? [`--host-resolver-rules=MAP *:${browserConfig.blockPort} ~NOTFOUND`] : [])],
      locale: browserConfig.locale,
      timezoneId: browserConfig.timezoneId,
      ...(display ? { env: { ...process.env, DISPLAY: display } } : {}),
    };
    // A real browser (fewer bot walls): GORK_BROWSER_PATH, else Chrome, else Brave or system Chromium, else Playwright's own.
    const tries = [
      ...(process.env.GORK_BROWSER_PATH ? [{ executablePath: process.env.GORK_BROWSER_PATH }] : []),
      { channel: "chrome" },
      ...BROWSERS.filter(existsSync).map((executablePath) => ({ executablePath })),
      {},
    ];
    let c: BrowserContext | undefined, first: unknown;
    for (const t of tries) {
      c = await chromium.launchPersistentContext(browserConfig.profile, { ...opts, ...t }).catch((e) => ((first ??= e), undefined));
      if (c) break;
    }
    if (!c) throw first;
    c.setDefaultTimeout(8_000);
    c.on("close", () => {
      ctx = null;
      pages.clear();
      tabSets.clear();
    });
    return c;
  })().catch((e) => {
    ctx = null;
    throw new Error(`Couldn't start Chrome: ${(e as Error).message.split("\n")[0]}`);
  });
  return ctx;
}

export async function closeBrowser() {
  clearTimeout(idle);
  const c = ctx;
  ctx = null;
  pages.clear();
  tabSets.clear();
  shots.clear();
  if (c) await (await c).close().catch(() => {});
}

/** Closes every tab of a conversation and forgets what it had (an erased incognito chat). */
export async function closeTabs(conversationId: number) {
  const tabs = tabSets.get(conversationId) ?? [];
  for (const m of [pages, tabSets, notes, saving, fetched, shots]) m.delete(conversationId);
  await Promise.all(tabs.map((p) => p.close().catch(() => {})));
}

async function pageFor(conversationId: number): Promise<Page> {
  clearTimeout(idle);
  idle = setTimeout(closeBrowser, browserConfig.idleMs);
  const p = pages.get(conversationId);
  if (p && !p.isClosed()) return p;
  const c = await context();
  // The first tab of a fresh profile is a blank one: reuse it.
  const blank = c.pages().find((x) => x.url() === "about:blank" && ![...pages.values()].includes(x));
  const page = blank ?? (await c.newPage());
  watch(conversationId, page);
  pages.set(conversationId, page);
  return page;
}

const note = (conversationId: number, line: string) => notes.set(conversationId, [...(notes.get(conversationId) ?? []), line].slice(-10));
const MAX_DOWNLOAD = 200 * 1024 * 1024; // the same cap as the download tool

/** Follows one tab of a conversation: the tabs it opens, its dialogs and its downloads. */
function watch(conversationId: number, page: Page) {
  const tabs = tabSets.get(conversationId) ?? [];
  if (!tabs.includes(page)) tabSets.set(conversationId, [...tabs, page]);
  // A link that opens a new tab moves this conversation to it; the old one stays in the list.
  page.on("popup", (pop) => {
    watch(conversationId, pop);
    pages.set(conversationId, pop);
    note(conversationId, "A new tab opened and is now the active one (browser_tabs lists them all).");
  });
  page.on("close", () => {
    const left = (tabSets.get(conversationId) ?? []).filter((p) => p !== page);
    tabSets.set(conversationId, left);
    if (pages.get(conversationId) === page) left.length ? pages.set(conversationId, left.at(-1)!) : pages.delete(conversationId);
  });
  // alert only has OK. A confirm (or "leave this page?") is accepted only when the step that raised it passed the gate.
  page.on("dialog", (d) => {
    const ok = d.type() === "alert" || ((d.type() === "confirm" || d.type() === "beforeunload") && armed.has(page));
    note(conversationId, `The page showed a ${d.type()} dialog: “${d.message().slice(0, 300)}”. It was ${ok ? "accepted" : "dismissed"}.${ok || d.type() === "prompt" ? "" : " If it should go ahead, redo the step with consequential set to true."}`);
    (ok ? d.accept() : d.dismiss()).catch(() => {});
  });
  page.on("download", (dl) => {
    const job = keep(conversationId, dl);
    saving.set(conversationId, [...(saving.get(conversationId) ?? []), job]);
  });
}

/** Saves a finished download to the files folder, so it shows under the reply. */
async function keep(conversationId: number, dl: Download) {
  try {
    const tmp = await dl.path();
    const name = dl.suggestedFilename() || "download";
    if (statSync(tmp).size > MAX_DOWNLOAD) return note(conversationId, `The download ${name} is over 200 MB, so it wasn't kept.`);
    const out = newFile(name);
    mkdirSync(join(out.path, ".."), { recursive: true });
    await dl.saveAs(out.path);
    const ref = out.ref();
    fetched.set(conversationId, [...(fetched.get(conversationId) ?? []), ref]);
    note(conversationId, `Downloaded ${ref.name}: [${ref.name}](${ref.url}). It shows under your reply.`);
  } catch (e) {
    note(conversationId, `A download failed: ${(e as Error).message.split("\n")[0]}`);
  }
}

/** Waits (a little) for downloads still being written, then hands over what's new and what the model should be told. */
async function drain(conversationId: number) {
  const jobs = saving.get(conversationId) ?? [];
  saving.delete(conversationId);
  if (jobs.length) await Promise.race([Promise.all(jobs), Bun.sleep(15_000)]);
  const files = fetched.get(conversationId) ?? [];
  fetched.delete(conversationId);
  const told = notes.get(conversationId) ?? [];
  notes.delete(conversationId);
  return { files, told };
}

export const browserShot = (conversationId: number) => shots.get(conversationId);

/** Every open tab, the one used last first: the app's browser view lists them, working or idle. */
export async function browserTabs(): Promise<BrowserLive[]> {
  const open = [...pages].filter(([, p]) => !p.isClosed());
  const tabs = await Promise.all(open.map(async ([id, p]) => ({ conversation_id: id, url: p.url(), title: await p.title().catch(() => ""), v: shots.get(id)?.live.v ?? 0 })));
  return tabs.sort((a, b) => b.v - a.v);
}

/** A fresh screenshot of this conversation's tab, for the app's live view; undefined if there's no tab. */
export async function browserFresh(conversationId: number) {
  const page = pages.get(conversationId);
  if (!page || page.isClosed()) return undefined;
  await capture(conversationId, page, () => {});
  return shots.get(conversationId);
}

/** The user clicking, typing or scrolling in the app's live view of a bot's tab. x and y are 0–1 across the screenshot. */
export type BrowserInput = { type: "click"; x: number; y: number } | { type: "type"; text: string } | { type: "key"; key: string } | { type: "scroll"; dy: number };
export async function browserInput(conversationId: number, ev: BrowserInput): Promise<string | null> {
  const page = pages.get(conversationId);
  if (!page || page.isClosed()) return "No browser for this conversation";
  clearTimeout(idle);
  idle = setTimeout(closeBrowser, browserConfig.idleMs);
  const vp = page.viewportSize() ?? { width: 1280, height: 860 };
  const unit = (n: unknown) => Math.min(1, Math.max(0, Number(n) || 0));
  try {
    switch (ev?.type) {
      case "click": await page.mouse.click(unit(ev.x) * vp.width, unit(ev.y) * vp.height); break;
      case "type": await page.keyboard.type(String(ev.text ?? "").slice(0, 2000)); break;
      case "key":
        if (!/^[A-Za-z0-9+]{1,30}$/.test(String(ev.key))) return "Unknown key";
        await page.keyboard.press(ev.key);
        break;
      case "scroll": await page.mouse.wheel(0, Math.max(-5000, Math.min(5000, Number(ev.dy) || 0))); break;
      default: return "Unknown input";
    }
  } catch (e) {
    return (e as Error).message.split("\n")[0];
  }
  await page.waitForTimeout(120);
  return null;
}

// Actions at machine speed get flagged: leave a short, uneven pause between steps on the same tab.
const lastStep = new WeakMap<Page, number>();
async function pace(page: Page) {
  const wait = (lastStep.get(page) ?? 0) + 500 + Math.random() * 900 - Date.now();
  if (wait > 0) await Bun.sleep(wait);
  lastStep.set(page, Date.now());
}

/** A bot check or block page: the model should hand over to the user, not retry. */
export const BOT_WALL = /captcha|verify (that )?you('| a)re (a )?human|are you a robot|unusual traffic|you have been blocked|access denied|press (and|&) hold|just a moment\.\.\.|checking your browser|attention required|security check/i;

/** The text of whatever lies over this element's centre (a popup, sheet or dialog), or "" when it's an empty layer. */
async function coverAt(page: Page, el: ReturnType<Page["getByRef"]>): Promise<string> {
  const box = await el.boundingBox().catch(() => null);
  if (!box) return "";
  return page.evaluate(([x, y]) => {
    const hit = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!hit) return "";
    // The popup's outermost box: the highest fixed-position, dialog or modal ancestor of what's on top.
    let root: HTMLElement = hit;
    for (let e: HTMLElement | null = hit; e && e !== document.body; e = e.parentElement) {
      if (getComputedStyle(e).position === "fixed" || e.getAttribute("role") === "dialog" || e.getAttribute("aria-modal") === "true") root = e;
    }
    return (root.innerText || "").replace(/\s+/g, " ").trim().slice(0, 300);
  }, [box.x + box.width / 2, box.y + box.height / 2] as const).catch(() => "");
}

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(400);
}

const SNAPSHOT_CAP = 20_000;
// Card details typed by browser_pay, per page: blanked out of every snapshot so they never reach the model.
const typedSecrets = new WeakMap<Page, string[]>();
const blank = (s: string, page: Page) => {
  for (const v of typedSecrets.get(page) ?? []) {
    const digits = v.replace(/\D/g, "");
    // A card number shows up spaced or dashed; a CVC only as a field's value, so prices with the same digits stay.
    s = digits.length > 4
      ? s.replace(new RegExp(digits.split("").join("[ -]?"), "g"), "•••• (hidden)")
      : s.replace(new RegExp(`(textbox[^\\n]*:\\s*)${digits}\\b`, "g"), "$1•••");
  }
  return s;
};
/** The whole page as an accessibility snapshot with refs, card details blanked out. */
async function fullSnapshot(page: Page) {
  const s = await page.ariaSnapshot({ mode: "ai" }).catch((e) => `(couldn't read the page: ${(e as Error).message.split("\n")[0]})`);
  return blank(s, page);
}
/** URL, title, and which tab this is when there are several. */
async function header(page: Page, conversationId: number) {
  const tabs = tabSets.get(conversationId) ?? [page];
  const tab = tabs.length > 1 ? `\nTab ${tabs.indexOf(page) + 1} of ${tabs.length} (browser_tabs lists and switches them)` : "";
  return `URL: ${page.url()}\nTitle: ${await page.title().catch(() => "")}${tab}`;
}
const capped = (s: string) => (s.length > SNAPSHOT_CAP ? s.slice(0, SNAPSHOT_CAP) + "\n… (page cut off; use browser_find to look for what you need further down)" : s);

/** What changed between two snapshots, line by line; "" when nothing did. */
export function snapshotDiff(before: string, after: string): string {
  const count = new Map<string, number>();
  for (const l of before.split("\n")) count.set(l, (count.get(l) ?? 0) + 1);
  const added: string[] = [];
  for (const l of after.split("\n")) {
    const n = count.get(l) ?? 0;
    if (n) count.set(l, n - 1);
    else added.push(`+ ${l}`);
  }
  const removed = [...count].flatMap(([l, n]) => Array(n).fill(`- ${l}`));
  return [...added, ...removed].join("\n");
}

async function capture(conversationId: number, page: Page, live: (b: BrowserLive) => void) {
  try {
    const jpeg = await page.screenshot({ type: "jpeg", quality: 82, timeout: 5_000 });
    const prev = shots.get(conversationId);
    const url = page.url();
    const title = await page.title().catch(() => "");
    const unchanged = prev && prev.live.url === url && prev.live.title === title && prev.jpeg.equals(jpeg);
    const b: BrowserLive = { conversation_id: conversationId, url, title, v: unchanged ? prev.live.v : Date.now() };
    shots.set(conversationId, { jpeg: unchanged ? prev.jpeg : jpeg, live: b });
    live(b);
  } catch {}
}

// ---- Tools ----

export const BROWSER_GUIDE = `You can use a real Chrome browser (its own profile, so logins stick) with the browser_* tools.
Open a page, then act on elements by the ref shown in the page snapshot, like [ref=e12]. Each action returns the page again: read it before the next step.
For clicks or typing that buy, pay, book, reserve, send, post, sign up, or delete something, set consequential to true; the user approves those first.
If a login, captcha or verification code blocks you, call browser_ask_user and wait. Never invent card numbers, passwords or codes.
If a site blocks you (403, "you have been blocked", "unusual traffic", a bot check), don't try to get around it: no fake user agents, no fetching it with curl or scripts. Call browser_ask_user so the user can pass the check in the window, or use another source and say which one.
After an action you get only what changed on the page; browser_read gives the whole page. On a long page, browser_find finds text or a role anywhere on it. While a site is searching or loading ("Searching flights…"), use browser_wait, not browser_read over and over.
Autocomplete fields (cities, stations, airports) often ignore pasted text: type with slowly true, then pick the suggestion.
After a step that books, pays, sends or submits goes through, read the confirmation before telling the user it's done, and quote the booking ID or order number when there is one.`;
export const LOOK_GUIDE = "browser_look shows you the tab as a picture. Use it only when the snapshot doesn't make the layout clear: seat maps, charts, or a captcha you're about to hand to the user.";

const ref = { type: "string", description: "Element ref from the latest snapshot, like e12" };
const element = { type: "string", description: "What the element is, in plain words, like “Search button”" };
const consequential = { type: "boolean", description: "True when this buys, pays, books, sends, posts, signs up or deletes something" };
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

export const browserTools: Tool[] = [
  fn("browser_open", "Open a URL in the browser tab for this chat. Returns the page snapshot.", { url: { type: "string" } }, ["url"]),
  fn("browser_read", "Read the current page again (snapshot with element refs).", {}),
  fn("browser_click", "Click an element.", { ref, element, consequential }, ["ref", "element"]),
  fn("browser_type", "Type text into a field, replacing what's there. submit presses Enter afterwards.", { ref, element, text: { type: "string" }, submit: { type: "boolean" }, slowly: { type: "boolean", description: "Type key by key, for autocomplete fields that ignore pasted text" }, consequential }, ["ref", "element", "text"]),
  fn("browser_select", "Pick options in a dropdown.", { ref, element, values: { type: "array", items: { type: "string" } } }, ["ref", "element", "values"]),
  fn("browser_press", "Press a key, like Enter, Escape, Tab or PageDown.", { key: { type: "string" } }, ["key"]),
  fn("browser_back", "Go back one page.", {}),
  fn("browser_find", "Find text or elements anywhere on the page, even past where the snapshot is cut off. Returns the matching lines with refs and a few lines around them.", { text: { type: "string", description: "Words to look for" }, role: { type: "string", description: "Element role, like button, link, textbox, row" } }),
  fn("browser_scroll", "Scroll an element into view, or the page up or down.", { ref: { ...ref, description: "Element to bring into view" }, direction: { type: "string", enum: ["up", "down"] }, pages: { type: "number", description: "How far, in screens (default 1)" } }),
  fn("browser_wait", "Wait until text appears or goes away, or the URL contains something. Up to 30 seconds.", { text: { type: "string" }, gone: { type: "boolean", description: "Wait for the text to go away instead" }, url: { type: "string", description: "Part of the URL to wait for" }, seconds: { type: "number", description: "Most to wait (default 10, max 30)" } }),
  fn("browser_tabs", "List this chat's tabs, switch to one, or close one.", { action: { type: "string", enum: ["list", "switch", "close"] }, tab: { type: "number", description: "Tab number from the list" } }, ["action"]),
  fn("browser_upload", "Attach files to a file field: /api/files/… links from files the user attached or phone_file_get copied.", { ref, element, files: { type: "array", items: { type: "string" } }, consequential }, ["ref", "element", "files"]),
  fn("browser_ask_user", "Ask the user to do something in the browser window themselves (log in, solve a captcha, enter a code), then wait until they say they're done.", { reason: { type: "string", description: "What they need to do" } }, ["reason"]),
];
export const payTool = fn(
  "browser_pay",
  "Pay on the current page with a saved card: asks the user first, then types the card into the form and clicks the pay button. Give the refs of the form's fields from the latest snapshot.",
  {
    card: { type: "string", description: "Card handle, like visa-4242" },
    amount: { type: "string", description: "Total with currency, as the page shows it, like ₹1,250" },
    merchant: { type: "string", description: "Who gets paid, like BookMyShow" },
    number_ref: { type: "string", description: "Card number field" },
    expiry_ref: { type: "string", description: "Expiry field (MM/YY), if it's one field" },
    month_ref: { type: "string", description: "Expiry month field or dropdown, if separate" },
    year_ref: { type: "string", description: "Expiry year field or dropdown, if separate" },
    cvc_ref: { type: "string", description: "Security code (CVV/CVC) field" },
    name_ref: { type: "string", description: "Name on card field, if there is one" },
    pay_ref: { type: "string", description: "The button that pays" },
  },
  ["card", "amount", "merchant", "number_ref", "cvc_ref", "pay_ref"],
);
export const lookTool = fn("browser_look", "See the tab as a picture, when the snapshot doesn't make the layout clear.", {});
export const BROWSER_TOOL_NAMES = new Set([...browserTools, payTool, lookTool].map((t) => t.function.name));
// These only look: no pause before them.
const NO_PACE = new Set(["browser_read", "browser_find", "browser_look", "browser_wait", "browser_ask_user"]);
export const hasBrowser = (bot: Bot) => bot.is_master || bot.skills.includes("browser");

// Money always waits for the user, even in Auto mode. Other consequential steps ask unless Auto mode is on.
const MONEY = /\b(pay|buy|purchase|place (your )?order|checkout|check out|complete (purchase|booking|order))\b/i;
const RISKY = /\b(book|reserve|confirm|submit|send|post|publish|delete|remove|cancel|subscribe|sign up|transfer)\b/i;

export async function runBrowserTool(
  bot: Bot,
  call: ToolCall,
  conversationId: number,
  card: (c: ShellCard) => void,
  live: (b: BrowserLive) => void,
  signal?: AbortSignal,
  db?: Db,
): Promise<{ result: string; card?: ShellCard; files?: FileRef[]; image?: string }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  try {
    const page = await pageFor(conversationId);
    const target = () => {
      if (typeof a.ref !== "string" || !a.ref.trim()) throw new Error("ref is required");
      return page.getByRef(a.ref.trim().replace(/^\[?ref=/, "").replace(/\]$/, ""));
    };
    let shown: ShellCard | undefined;
    // Ask before anything that spends money or can't be taken back.
    const gate = async (what: string) => {
      const label = `${a.element ?? ""} ${a.text ?? ""}`;
      const money = MONEY.test(label);
      if (!money && !(a.consequential === true || RISKY.test(String(a.element ?? "")))) return true;
      const c: ShellCard = { id: call.id, kind: "browser", command: `${what}\nOn: ${page.url()}`, reason: money ? "This may spend money" : "This can't be undone", status: "running" };
      if (bot.auto_mode && !money) {
        card((shown = c));
        armed.add(page);
        return true;
      }
      const ok = await ask(bot, c, conversationId, card);
      shown = ok ? c : { ...c, status: "denied" };
      if (ok) armed.add(page);
      return ok;
    };
    // The result: what happened, dialogs and downloads since, then the page. `diff`: only what changed, when that's
    // much less than the whole page (browser_read and the like always send it whole).
    const finish = async (result: string, diff = false) => {
      await settle(page);
      armed.delete(page);
      const now = pages.get(conversationId) ?? page; // a click may have opened a new tab
      await capture(conversationId, now, live);
      if (shown) card((shown = { ...shown, status: "done", output: "Done" }));
      const raw = await fullSnapshot(now);
      const prev = lastSnap.get(now);
      lastSnap.set(now, raw);
      const changes = diff && prev !== undefined ? snapshotDiff(prev, raw) : undefined;
      const body = changes !== undefined && changes.length < raw.length * 0.4
        ? `Only what changed since the last snapshot (+ added, - gone; browser_read gives the whole page):\n${capped(changes) || "(nothing on the page changed)"}`
        : capped(raw);
      const wall = BOT_WALL.test(raw.slice(0, 3000))
        ? "\n\nThis looks like a bot check or block page. Don't retry, reload or work around it: call browser_ask_user now so the user can pass it, then read the page again."
        : "";
      const { files, told } = await drain(conversationId);
      return { result: `${result}${told.length ? "\n" + told.join("\n") : ""}${wall}\n\n${await header(now, conversationId)}\n\n${body}`, card: shown, files };
    };
    if (!NO_PACE.has(call.name) && !(call.name === "browser_tabs" && a.action !== "switch" && a.action !== "close")) await pace(page);
    switch (call.name) {
      case "browser_pay": {
        if (!db || !hasPayments(bot)) return { result: "Error: this bot can't make payments (it needs the Payments skill)" };
        const saved = cardByHandle(db, String(a.card ?? ""));
        if (!saved) return { result: `Error: no card "${a.card}". Saved cards: ${db.cards().map(handle).join(", ") || "none (the user adds them in Settings › Payment cards)"}` };
        const missing = ["number_ref", "cvc_ref", "pay_ref"].filter((k) => !a[k]);
        if (missing.length || !(a.expiry_ref || (a.month_ref && a.year_ref))) return { result: `Error: give the refs of the card form's fields: ${[...missing, ...(a.expiry_ref || (a.month_ref && a.year_ref) ? [] : ["expiry_ref (or month_ref and year_ref)"])].join(", ")}` };
        const refs = ["number_ref", "cvc_ref", "pay_ref", "expiry_ref", "month_ref", "year_ref", "name_ref"].filter((k) => a[k]);
        const el = (k: string) => page.getByRef(String(a[k]).trim().replace(/^\[?ref=/, "").replace(/\]$/, ""));
        for (const k of refs) if (!(await el(k).count().catch(() => 0))) return { result: `Error: ${k} "${a[k]}" isn't on the page any more; read the page and try again` };
        // Money: always asks, Auto mode or not.
        const c: ShellCard = { id: call.id, kind: "payment", command: `Pay ${a.amount} to ${a.merchant}\nCard: ${saved.label} (${saved.brand} ••${saved.last4})\nOn: ${page.url()}`, reason: "This spends money", status: "running" };
        if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve this payment. Nothing was typed or paid. Don't retry; ask them what to do.", card: { ...c, status: "denied" } };
        shown = c;
        armed.add(page);
        const secret = await openCard(db, saved.id);
        if (!secret) return { result: "Error: that card is gone", card: { ...c, status: "done", output: "Card not found" } };
        typedSecrets.set(page, [secret.number, secret.cvc]);
        const [mm, yy] = secret.exp.split("/");
        const put = async (k: string, ...values: string[]) => {
          if (!a[k]) return;
          const field = el(k);
          if ((await field.evaluate((e) => e.tagName).catch(() => "")) === "SELECT") {
            for (const v of values) if (await field.selectOption(v).then(() => true, () => false)) return;
            throw new Error(`couldn't pick ${k.replace("_ref", "")} in its dropdown`);
          }
          await field.fill(values[0]);
        };
        await put("number_ref", secret.number);
        await put("expiry_ref", `${mm}/${yy}`);
        await put("month_ref", mm, String(Number(mm)));
        await put("year_ref", `20${yy}`, yy);
        await put("cvc_ref", secret.cvc);
        if (secret.name) await put("name_ref", secret.name);
        await el("pay_ref").click();
        return finish(`Filled ${handle(saved)} and clicked pay for ${a.amount} to ${a.merchant}. Read the page: if the bank asks for a code, get it with phone_otp or browser_ask_user; otherwise tell the user whether it went through.`);
      }
      case "browser_open": {
        let url = String(a.url ?? "").trim();
        if (!url) return { result: "Error: url is required" };
        if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
        if (!/^https?:/i.test(url)) return { result: "Error: only http(s) pages can be opened" };
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        return finish(`Opened ${page.url()}`);
      }
      case "browser_read":
        return finish("Current page:");
      case "browser_click": {
        const el = target();
        if (!(await gate(`Click “${a.element}”`))) return { result: "The user did not approve, so nothing was clicked. Don't retry; ask them what to do.", card: shown };
        // Something lies over the element, so a normal click would wait forever for it to be on top.
        const blocked = await el.click({ timeout: 3_000 }).then(() => null, (e: Error) => e);
        if (!blocked) return finish(`Clicked ${a.element}`, true);
        if (!/intercepts pointer events|Timeout/.test(blocked.message)) throw blocked;
        // 1. Often a sticky header or bar: bring the element to the middle of the screen and click normally.
        await el.evaluate((e) => e.scrollIntoView({ block: "center" })).catch(() => {});
        if (!(await el.click({ timeout: 2_000 }).then(() => null, (e: Error) => e))) return finish(`Clicked ${a.element}`, true);
        // 2. A popup with something in it (options to pick, "replace your cart?", a login): never click through it,
        //    or the click lands on the page behind and nothing happens. Tell the model what it says.
        const cover = await coverAt(page, el);
        if (cover) return { result: `Couldn't click ${a.element}: a popup is open over it, saying: “${cover}”. Deal with the popup first (read the page and use its buttons, like Add, Continue or Replace; or press Escape to close it), then try again.` };
        // 3. An invisible layer (nothing in it): click the element itself, so its own click handler runs.
        await el.evaluate((e) => (e as HTMLElement).click());
        return finish(`Clicked ${a.element} directly: an invisible layer was lying over it. Check the page changed as expected.`);
      }
      case "browser_type": {
        const el = target();
        if (a.submit && !(await gate(`Type “${a.text}” into ${a.element} and submit`))) return { result: "The user did not approve, so nothing was submitted.", card: shown };
        if (a.slowly) {
          // Key by key, so autocomplete fields see real typing and show their suggestions.
          await el.fill("");
          await el.pressSequentially(String(a.text ?? ""), { delay: 80 });
          await page.waitForTimeout(600);
        } else await el.fill(String(a.text ?? ""));
        if (a.submit) await el.press("Enter");
        return finish(`Typed into ${a.element}`, true);
      }
      case "browser_select": {
        const values = Array.isArray(a.values) ? a.values.map(String) : [String(a.values ?? "")];
        await target().selectOption(values);
        return finish(`Picked ${values.join(", ")} in ${a.element}`, true);
      }
      case "browser_press": {
        const key = String(a.key ?? "").trim();
        if (!key) return { result: "Error: key is required" };
        await page.keyboard.press(key);
        return finish(`Pressed ${key}`, true);
      }
      case "browser_back":
        await page.goBack({ waitUntil: "domcontentloaded" });
        return finish("Went back");
      case "browser_find": {
        const text = String(a.text ?? "").trim().toLowerCase();
        const role = String(a.role ?? "").trim().toLowerCase();
        if (!text && !role) return { result: "Error: give text or a role to look for" };
        const lines = (await fullSnapshot(page)).split("\n");
        const hits = lines.flatMap((l, i) => {
          const t = l.toLowerCase();
          return (!text || t.includes(text)) && (!role || t.trimStart().startsWith(`- ${role}`)) ? [i] : [];
        });
        if (!hits.length) return { result: `Nothing on the page matches${text ? ` “${a.text}”` : ""}${role ? ` (role ${role})` : ""}.\n\n${await header(page, conversationId)}` };
        // Each hit with two lines either side; overlapping windows merge.
        const blocks: [number, number][] = [];
        for (const i of hits.slice(0, 30)) {
          const [from, to] = [Math.max(0, i - 2), Math.min(lines.length - 1, i + 2)];
          const last = blocks.at(-1);
          if (last && from <= last[1] + 1) last[1] = to;
          else blocks.push([from, to]);
        }
        const out = blocks.map(([f, t]) => lines.slice(f, t + 1).join("\n")).join("\n…\n");
        return { result: `${hits.length} match${hits.length === 1 ? "" : "es"}${hits.length > 30 ? " (first 30 shown)" : ""}:\n\n${await header(page, conversationId)}\n\n${capped(out)}` };
      }
      case "browser_scroll": {
        if (typeof a.ref === "string" && a.ref.trim()) {
          await target().scrollIntoViewIfNeeded();
          return finish(`Scrolled ${a.element ?? "the element"} into view`, true);
        }
        const vp = page.viewportSize() ?? { width: 1280, height: 860 };
        const screens = Math.min(10, Math.max(0.2, Number(a.pages) || 1));
        await page.mouse.wheel(0, (a.direction === "up" ? -1 : 1) * screens * vp.height * 0.9);
        return finish(`Scrolled ${a.direction === "up" ? "up" : "down"}`, true);
      }
      case "browser_wait": {
        const ms = Math.min(30, Math.max(1, Number(a.seconds) || 10)) * 1000;
        const text = String(a.text ?? "").trim(), url = String(a.url ?? "").trim();
        if (!text && !url) return { result: "Error: give text or url to wait for" };
        const what = url ? `the URL to contain “${url}”` : `“${text}” to ${a.gone ? "go away" : "appear"}`;
        const ok = await (url
          ? page.waitForURL((u) => u.href.includes(url), { timeout: ms, waitUntil: "commit" })
          : page.getByText(text).first().waitFor({ state: a.gone ? "hidden" : "visible", timeout: ms })
        ).then(() => true, () => false);
        return finish(ok ? `Done waiting for ${what}.` : `Waited ${ms / 1000} s and ${what} didn't happen. The page as it is now:`, true);
      }
      case "browser_tabs": {
        const tabs = (tabSets.get(conversationId) ?? []).filter((p) => !p.isClosed());
        const n = Math.floor(Number(a.tab));
        if (a.action === "switch" || a.action === "close") {
          const tab = tabs[n - 1];
          if (!tab) return { result: `Error: no tab ${a.tab}; there ${tabs.length === 1 ? "is 1 tab" : `are ${tabs.length} tabs`}. Use browser_tabs list.` };
          if (a.action === "switch") {
            pages.set(conversationId, tab);
            await tab.bringToFront().catch(() => {});
            return finish(`Switched to tab ${n}`);
          }
          await tab.close();
          const left = pages.get(conversationId);
          return left ? finish(`Closed tab ${n}`) : { result: `Closed tab ${n}. No tabs are left; browser_open starts a new one.` };
        }
        const active = pages.get(conversationId);
        const list = await Promise.all(tabs.map(async (p, i) => `${i + 1}. ${await p.title().catch(() => "")} · ${p.url()}${p === active ? " (active)" : ""}`));
        return { result: list.join("\n") || "No tabs open." };
      }
      case "browser_upload": {
        const links = (Array.isArray(a.files) ? a.files : [a.files]).filter(Boolean).map(String);
        const found = links.map((l) => ({ l, f: fileAt(l) }));
        const missing = found.find((x) => !x.f);
        if (!links.length || missing) return { result: `Error: no file "${missing?.l ?? ""}": give /api/files/… links from the chat or phone_file_get` };
        const names = links.map((l) => decodeURIComponent(l.split("/").pop() ?? l).replace(/^\d+-/, "")).join(", ");
        const el = target();
        if (!(await gate(`Upload ${names} to “${a.element}”`))) return { result: "The user did not approve, so nothing was uploaded.", card: shown };
        const paths = found.map((x) => x.f!.path);
        // A file input takes them directly; a styled "Upload" button opens a file picker, which gets them instead.
        const direct = await el.setInputFiles(paths).then(() => true, () => false);
        if (!direct) {
          const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5_000 }), el.click()]);
          await chooser.setFiles(paths);
        }
        return finish(`Attached ${names} to ${a.element}`, true);
      }
      case "browser_look": {
        await capture(conversationId, page, live);
        const jpeg = await page.screenshot({ type: "jpeg", quality: 70, scale: "css", timeout: 5_000 });
        return { result: `Here is the tab as a picture (${page.url()}).`, image: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
      }
      case "browser_ask_user": {
        if (signal?.aborted) return { result: "Stopped." };
        await page.bringToFront().catch(() => {});
        const c: ShellCard = { id: call.id, kind: "handoff", command: `${String(a.reason ?? "Your turn in the browser")}\nOn: ${page.url()}`, reason: "Your turn in the browser: open it from the globe at the top of the chat, then click and type there", status: "running" };
        const ok = await ask(bot, c, conversationId, card);
        if (!ok) return { result: "The user cancelled. Stop and tell them what's left to do.", card: { ...c, status: "denied" } };
        shown = c;
        return finish("The user says they're done.");
      }
    }
    return { result: `Error: unknown tool ${call.name}` };
  } catch (e) {
    const msg = (e as Error).message.split("\n")[0];
    // A click that never lands is almost always a popup or banner in the way.
    const hint = /Timeout/.test(msg) && /click|type|select/.test(call.name) ? " Something may be covering it (cookie banner, popup, overlay): read the page and close that first, or press Escape." : "";
    return { result: `Error: ${msg}${hint}` };
  }
}
