import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import type { Bot } from "./db";
import type { Tool, ToolCall } from "./llm";
import { askApproval as ask, type ShellCard } from "./shell";

// One Chrome with its own profile (logins stick between runs), one tab per conversation.
export const browserConfig = {
  profile: process.env.GORK_BROWSER_PROFILE ?? join(process.env.GORK_DATA ?? join(homedir(), ".gork"), "chrome"),
  // Headless when asked, or on a Linux machine with no screen (a VM or homelab box).
  headless: process.env.GORK_BROWSER_HEADLESS === "1" || (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY),
  idleMs: 15 * 60_000,
};

// Installed browsers to try after Chrome, in order: Brave, then a system Chromium (Linux).
const BROWSERS = ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/usr/bin/brave-browser", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];

let ctx: Promise<BrowserContext> | null = null;
let idle: Timer | undefined;
const pages = new Map<number, Page>();
export type BrowserLive = { conversation_id: number; url: string; title: string; v: number };
const shots = new Map<number, { jpeg: Buffer; live: BrowserLive }>();

function context(): Promise<BrowserContext> {
  ctx ??= (async () => {
    const opts = { headless: browserConfig.headless, viewport: { width: 1280, height: 860 }, args: ["--no-first-run", "--no-default-browser-check"] };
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
  shots.clear();
  if (c) await (await c).close().catch(() => {});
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
  // A link that opens a new tab moves this conversation to it.
  page.on("popup", (pop) => pages.set(conversationId, pop));
  pages.set(conversationId, page);
  return page;
}

export const browserShot = (conversationId: number) => shots.get(conversationId);

async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(400);
}

const SNAPSHOT_CAP = 20_000;
async function snapshot(page: Page) {
  let s = await page.ariaSnapshot({ mode: "ai" }).catch((e) => `(couldn't read the page: ${(e as Error).message.split("\n")[0]})`);
  if (s.length > SNAPSHOT_CAP) s = s.slice(0, SNAPSHOT_CAP) + "\n… (page cut off; scroll with browser_press PageDown and read again)";
  return `URL: ${page.url()}\nTitle: ${await page.title().catch(() => "")}\n\n${s}`;
}

async function capture(conversationId: number, page: Page, live: (b: BrowserLive) => void) {
  try {
    const jpeg = await page.screenshot({ type: "jpeg", quality: 60, timeout: 5_000 });
    const b: BrowserLive = { conversation_id: conversationId, url: page.url(), title: await page.title().catch(() => ""), v: Date.now() };
    shots.set(conversationId, { jpeg, live: b });
    live(b);
  } catch {}
}

// ---- Tools ----

export const BROWSER_GUIDE = `You can use a real Chrome browser (its own profile, so logins stick) with the browser_* tools.
Open a page, then act on elements by the ref shown in the page snapshot, like [ref=e12]. Each action returns the page again: read it before the next step.
For clicks or typing that buy, pay, book, reserve, send, post, sign up, or delete something, set consequential to true; the user approves those first.
If a login, captcha or verification code blocks you, call browser_ask_user and wait. Never invent card numbers, passwords or codes.
If a site blocks you (403, "you have been blocked", "unusual traffic", a bot check), don't try to get around it: no fake user agents, no fetching it with curl or scripts. Call browser_ask_user so the user can pass the check in the window, or use another source and say which one.`;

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
  fn("browser_type", "Type text into a field, replacing what's there. submit presses Enter afterwards.", { ref, element, text: { type: "string" }, submit: { type: "boolean" }, consequential }, ["ref", "element", "text"]),
  fn("browser_select", "Pick options in a dropdown.", { ref, element, values: { type: "array", items: { type: "string" } } }, ["ref", "element", "values"]),
  fn("browser_press", "Press a key, like Enter, Escape, Tab or PageDown.", { key: { type: "string" } }, ["key"]),
  fn("browser_back", "Go back one page.", {}),
  fn("browser_ask_user", "Ask the user to do something in the browser window themselves (log in, solve a captcha, enter a code), then wait until they say they're done.", { reason: { type: "string", description: "What they need to do" } }, ["reason"]),
];
export const BROWSER_TOOL_NAMES = new Set(browserTools.map((t) => t.function.name));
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
): Promise<{ result: string; card?: ShellCard }> {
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
        return true;
      }
      const ok = await ask(bot, c, conversationId, card);
      shown = ok ? c : { ...c, status: "denied" };
      return ok;
    };
    const finish = async (result: string) => {
      await settle(page);
      await capture(conversationId, page, live);
      if (shown) card((shown = { ...shown, status: "done", output: "Done" }));
      return { result: `${result}\n\n${await snapshot(page)}`, card: shown };
    };
    switch (call.name) {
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
        await el.click();
        return finish(`Clicked ${a.element}`);
      }
      case "browser_type": {
        const el = target();
        if (a.submit && !(await gate(`Type “${a.text}” into ${a.element} and submit`))) return { result: "The user did not approve, so nothing was submitted.", card: shown };
        await el.fill(String(a.text ?? ""));
        if (a.submit) await el.press("Enter");
        return finish(`Typed into ${a.element}`);
      }
      case "browser_select": {
        const values = Array.isArray(a.values) ? a.values.map(String) : [String(a.values ?? "")];
        await target().selectOption(values);
        return finish(`Picked ${values.join(", ")} in ${a.element}`);
      }
      case "browser_press": {
        const key = String(a.key ?? "").trim();
        if (!key) return { result: "Error: key is required" };
        await page.keyboard.press(key);
        return finish(`Pressed ${key}`);
      }
      case "browser_back":
        await page.goBack({ waitUntil: "domcontentloaded" });
        return finish("Went back");
      case "browser_ask_user": {
        if (signal?.aborted) return { result: "Stopped." };
        await page.bringToFront().catch(() => {});
        const c: ShellCard = { id: call.id, kind: "handoff", command: `${String(a.reason ?? "Your turn in the browser")}\nOn: ${page.url()}`, reason: "Your turn in the Gork Chrome window", status: "running" };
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
