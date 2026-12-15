import { existsSync } from "node:fs";
import type { Subprocess } from "bun";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import type { Bot } from "./db";
import type { Tool, ToolCall } from "./llm";
import { askApproval as ask, type ShellCard } from "./shell";
import { cardByHandle, handle, hasPayments, openCard } from "./payments";
import type { Db } from "./db";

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
};

// A screenless Linux box (homelab): run Chrome headed on a virtual screen. The user steps in (a captcha, a login)
// through the app's live view, which clicks and types into the tab (browserInput).
const DISPLAY_NUM = ":99";
let xvfb: Subprocess | undefined;
async function screen(): Promise<string | undefined> {
  if (!browserConfig.noScreen || browserConfig.headless || !Bun.which("Xvfb")) return undefined;
  if (!xvfb || xvfb.exitCode !== null) {
    xvfb = Bun.spawn(["Xvfb", DISPLAY_NUM, "-screen", "0", "1280x900x24", "-nolisten", "tcp"], { stdout: "ignore", stderr: "ignore" });
    // Up in well under a second; one already running on :99 (an earlier gorkd) is fine too.
    for (let i = 0; i < 30 && !existsSync(`/tmp/.X11-unix/X${DISPLAY_NUM.slice(1)}`); i++) await Bun.sleep(100);
  }
  return DISPLAY_NUM;
}
process.on("exit", () => xvfb?.kill());

// Installed browsers to try after Chrome, in order: Helium, Brave, then a system Chromium (Linux).
const BROWSERS = ["/Applications/Helium.app/Contents/MacOS/Helium", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/usr/bin/brave-browser", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];

let ctx: Promise<BrowserContext> | null = null;
let idle: Timer | undefined;
const pages = new Map<number, Page>();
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
      args: ["--no-first-run", "--no-default-browser-check", "--disable-blink-features=AutomationControlled"],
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
async function snapshot(page: Page) {
  let s = await page.ariaSnapshot({ mode: "ai" }).catch((e) => `(couldn't read the page: ${(e as Error).message.split("\n")[0]})`);
  s = blank(s, page);
  if (s.length > SNAPSHOT_CAP) s = s.slice(0, SNAPSHOT_CAP) + "\n… (page cut off; scroll with browser_press PageDown and read again)";
  return `URL: ${page.url()}\nTitle: ${await page.title().catch(() => "")}\n\n${s}`;
}

async function capture(conversationId: number, page: Page, live: (b: BrowserLive) => void) {
  try {
    const jpeg = await page.screenshot({ type: "jpeg", quality: 82, timeout: 5_000 });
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
export const BROWSER_TOOL_NAMES = new Set([...browserTools, payTool].map((t) => t.function.name));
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
      const snap = await snapshot(page);
      const wall = BOT_WALL.test(snap.slice(0, 3000))
        ? "\n\nThis looks like a bot check or block page. Don't retry, reload or work around it: call browser_ask_user now so the user can pass it, then read the page again."
        : "";
      return { result: `${result}${wall}\n\n${snap}`, card: shown };
    };
    if (call.name !== "browser_read" && call.name !== "browser_ask_user") await pace(page);
    switch (call.name) {
      case "browser_pay": {
        if (!db || !hasPayments(bot)) return { result: "Error: this bot can't make payments (it needs the Payments skill)" };
        const saved = cardByHandle(db, String(a.card ?? ""));
        if (!saved) return { result: `Error: no card "${a.card}". Saved cards: ${db.cards().map(handle).join(", ") || "none (the user adds them in Integrations › Payment cards)"}` };
        const missing = ["number_ref", "cvc_ref", "pay_ref"].filter((k) => !a[k]);
        if (missing.length || !(a.expiry_ref || (a.month_ref && a.year_ref))) return { result: `Error: give the refs of the card form's fields: ${[...missing, ...(a.expiry_ref || (a.month_ref && a.year_ref) ? [] : ["expiry_ref (or month_ref and year_ref)"])].join(", ")}` };
        const refs = ["number_ref", "cvc_ref", "pay_ref", "expiry_ref", "month_ref", "year_ref", "name_ref"].filter((k) => a[k]);
        const el = (k: string) => page.getByRef(String(a[k]).trim().replace(/^\[?ref=/, "").replace(/\]$/, ""));
        for (const k of refs) if (!(await el(k).count().catch(() => 0))) return { result: `Error: ${k} "${a[k]}" isn't on the page any more; read the page and try again` };
        // Money: always asks, Auto mode or not.
        const c: ShellCard = { id: call.id, kind: "payment", command: `Pay ${a.amount} to ${a.merchant}\nCard: ${saved.label} (${saved.brand} ••${saved.last4})\nOn: ${page.url()}`, reason: "This spends money", status: "running" };
        if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve this payment. Nothing was typed or paid. Don't retry; ask them what to do.", card: { ...c, status: "denied" } };
        shown = c;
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
        if (!blocked) return finish(`Clicked ${a.element}`);
        if (!/intercepts pointer events|Timeout/.test(blocked.message)) throw blocked;
        // 1. Often a sticky header or bar: bring the element to the middle of the screen and click normally.
        await el.evaluate((e) => e.scrollIntoView({ block: "center" })).catch(() => {});
        if (!(await el.click({ timeout: 2_000 }).then(() => null, (e: Error) => e))) return finish(`Clicked ${a.element}`);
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
