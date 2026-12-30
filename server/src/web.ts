import type { Db } from "./db";
import type { Tool, ToolCall } from "./types";
import { secrets } from "./secrets";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pdfText } from "./filetools";
import { forgetSuggestions } from "./suggest";

// ---- Web search (Brave Search API) and plain page reads ----

const BRAVE = "brave-search-key";
let braveKey: Promise<string | null> | undefined; // read once, kept in memory: it's checked on every turn
export const webSecrets = {
  get: async () => process.env.GORK_BRAVE_KEY ?? (await (braveKey ??= secrets.get(BRAVE).catch(() => null))),
  set: (value: string) => ((braveKey = undefined), secrets.set(BRAVE, value)),
  delete: () => ((braveKey = undefined), secrets.delete(BRAVE).catch(() => false)),
};
export const webHttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }) };

const PAGE_CAP = 15_000;
const BYTES_CAP = 3_000_000;

/** Visible text of an HTML page: scripts, styles and hidden bits dropped, whitespace squeezed. The page's main content
 *  only: inside its <article> or <main> when it has one, and never its nav, header, footer or aside. */
export async function htmlToText(html: string): Promise<{ title: string; text: string }> {
  let title = "";
  const parts: string[] = [];
  let skip = 0;
  // With an <article> or <main>, text outside it is menus and links; without one, everything (but the chrome) counts.
  const focus = /<(article|main)[\s>]/i.test(html);
  let inside = 0;
  const SKIP = "script,style,noscript,svg,template,iframe,head,title,nav,header,footer,aside";
  const BLOCK = "p,div,li,tr,h1,h2,h3,h4,h5,h6,br,section,article,header,footer,td,th,blockquote,pre";
  const count = (e: { onEndTag(f: () => void): void }, dec: () => void) => {
    try { e.onEndTag(dec); } catch { dec(); } // a void or self-closed tag has no end
  };
  await new HTMLRewriter()
    .on("title", { text: (t) => void (title += t.text) })
    .on("article,main", { element: (e) => { inside++; count(e, () => void inside--); } })
    .on(SKIP, { element: (e) => { skip++; count(e, () => void skip--); } })
    .on(BLOCK, { element: () => void parts.push("\n") })
    .onDocument({ text: (t) => void (skip || (focus && !inside) || parts.push(t.text)) })
    .transform(new Response(html))
    .text();
  const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
  const text = decode(parts.join(""))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { title: decode(title).trim(), text };
}

// Pages on this machine or the local network are off limits: a page could otherwise send a bot to the server itself.
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

export const webTools = (hasKey: boolean): Tool[] => [
  ...(hasKey
    ? [{
        type: "function" as const,
        function: {
          name: "web_search",
          description: "Search the web. Returns titles, links and snippets. Use this first for facts, news, prices, showtimes, opening hours.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string" },
              country: { type: "string", description: "Two-letter country code to localise results, like IN or US" },
              freshness: { type: "string", enum: ["day", "week", "month", "year"], description: "Only results from this recent period" },
              type: { type: "string", enum: ["web", "news"], description: "news: news articles, each with its date" },
              count: { type: "number", description: "How many results (default 8, max 20)" },
              offset: { type: "number", description: "Skip this many pages of results, for more" },
            },
            required: ["query"],
          },
        },
      }]
    : []),
  {
    type: "function",
    function: {
      name: "web_fetch",
      description: "Read a web page as plain text (no browser, fast). Use it to read a search result. For pages that need clicks, logins or JavaScript, use the browser.",
      parameters: { type: "object", properties: { url: { type: "string" }, offset: { type: "number", description: "Start reading at this character, to read past where the page was cut off" } }, required: ["url"] },
    },
  },
];
export const WEB_TOOL_NAMES = new Set(["web_search", "web_fetch"]);

export const WEB_GUIDE = (hasKey: boolean) =>
  hasKey
    ? "For facts, news, prices, showtimes or anything current, use web_search first (type news for news), then web_fetch a result if the snippet isn't enough. When a page can't be read, answer from the search snippets. Open the browser only to act on a site (book, fill a form) or when a page needs JavaScript. Say which site each fact came from."
    : "web_search isn't set up (the user can add a Brave Search key in Settings). Use web_fetch for pages you know.";

/** One page read, kept for the turn: reading on (offset) or reading it again doesn't fetch it twice. */
type Page = { url: string; title: string; text: string; html?: boolean };
export type WebCache = Map<string, Promise<Page | string>>;
const LANG = (process.env.LANG?.match(/^([a-z]{2})_([A-Z]{2})/)?.slice(1).join("-") ?? "en-US") + ",en;q=0.9";

/** Fetches a page and turns it into text: HTML (its main content), PDF, pretty JSON or plain text. A string is an error. */
async function readPage(url: URL, browser: boolean): Promise<Page | string> {
  const elsewhere = browser ? "try another source or the browser" : "answer from the search snippets or try another source";
  // An honest user agent; the language a browser on this machine would ask for.
  const r = await webHttp.fetch(url.href, { headers: { "user-agent": "Gork/0.1 (personal assistant)", accept: "text/html,text/plain,application/json;q=0.9,application/pdf;q=0.8,*/*;q=0.5", "accept-language": LANG }, redirect: "follow" });
  if (r.status === 403 || r.status === 429 || r.status === 503) return `Error: the site refused (${r.status}). Don't work around it; ${elsewhere}.`;
  if (!r.ok) return `Error: ${r.status} ${r.statusText}`;
  const type = r.headers.get("content-type") ?? "";
  if (/pdf/.test(type) || /\.pdf$/i.test(new URL(r.url || url.href).pathname)) {
    const dir = mkdtempSync(join(tmpdir(), "gork-web-"));
    try {
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > BYTES_CAP * 5) return "Error: that PDF is over 15 MB; use download to save it instead";
      writeFileSync(join(dir, "page.pdf"), bytes);
      const text = await pdfText(join(dir, "page.pdf"));
      return { url: r.url, title: "", text: text || "(a PDF with no text in it: probably a scan)" };
    } catch (e) {
      return `Error: couldn't read the PDF: ${(e as Error).message}`;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!/text|json|xml/.test(type)) return `Error: not a text page (${type || "unknown type"})`;
  const raw = (await r.text()).slice(0, BYTES_CAP);
  if (/json/.test(type)) {
    try {
      return { url: r.url, title: "", text: JSON.stringify(JSON.parse(raw), null, 2) };
    } catch {}
  }
  const { title, text } = /html/.test(type) ? await htmlToText(raw) : { title: "", text: raw };
  return { url: r.url, title, text, html: /html/.test(type) };
}

/** Runs web_search or web_fetch. `browser`: the bot can open pages in the browser; `cache`: pages read this turn. */
export async function runWebTool(call: ToolCall, opts: { browser?: boolean; cache?: WebCache } = {}): Promise<string> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  try {
    if (call.name === "web_search") {
      const key = await webSecrets.get();
      if (!key) return "Error: web search isn't set up. Ask the user to add a Brave Search key in Settings.";
      const q = String(a.query ?? "").trim();
      if (!q) return "Error: query is required";
      const news = a.type === "news";
      const p = new URLSearchParams({ q, count: String(Math.min(20, Math.max(1, Math.floor(Number(a.count) || 8)))) });
      if (Number(a.offset) > 0) p.set("offset", String(Math.min(9, Math.floor(Number(a.offset)))));
      if (typeof a.country === "string" && /^[a-z]{2}$/i.test(a.country)) p.set("country", a.country.toUpperCase());
      const fresh = ({ day: "pd", week: "pw", month: "pm", year: "py" } as Record<string, string>)[a.freshness];
      if (fresh) p.set("freshness", fresh);
      const r = await webHttp.fetch(`https://api.search.brave.com/res/v1/${news ? "news" : "web"}/search?${p}`, { headers: { accept: "application/json", "x-subscription-token": key } });
      if (r.status === 401 || r.status === 403) return "Error: the Brave Search key was refused. Ask the user to check it in Settings.";
      if (r.status === 429) return `Error: Brave Search rate limit reached. Wait a bit${opts.browser ? " or use the browser" : ""}.`;
      if (!r.ok) return `Error: search failed (${r.status})`;
      const j: any = await r.json();
      const results = ((news ? j.results : j.web?.results) ?? []) as any[];
      if (!results.length) return "No results.";
      const strip = (s: string) => String(s ?? "").replace(/<[^>]+>/g, "");
      // News: each result's date, so "latest" means latest.
      const when = (x: any) => (news && x.page_age ? ` · ${String(x.page_age).slice(0, 10)}${x.age ? ` (${x.age})` : ""}` : x.age ? ` · ${x.age}` : "");
      return results.map((x, i) => `${i + 1}. ${strip(x.title)}\n${x.url}${when(x)}${x.meta_url?.hostname && news ? ` · ${x.meta_url.hostname}` : ""}\n${strip(x.description)}`).join("\n\n");
    }
    if (call.name === "web_fetch") {
      let url: URL;
      try {
        url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(String(a.url)) ? String(a.url) : `https://${a.url}`);
      } catch {
        return "Error: that isn't a valid URL";
      }
      if (!/^https?:$/.test(url.protocol)) return "Error: only http(s) pages can be read";
      if (PRIVATE.test(url.hostname)) return "Error: pages on this machine or the local network can't be read with web_fetch";
      const cache = opts.cache ?? new Map();
      let page = cache.get(url.href);
      if (!page) cache.set(url.href, (page = readPage(url, !!opts.browser)));
      const got = await page;
      if (typeof got === "string") return got;
      // Next to nothing: the page is built by JavaScript.
      if (got.html && got.text.replace(/\s+/g, "").length < 200)
        return `URL: ${got.url}\n${got.title ? `Title: ${got.title}\n` : ""}\n${got.text || "(no text)"}\n\nThis page has almost no text without JavaScript. ${opts.browser ? "Open it with browser_open to read it." : "Answer from the search snippets instead, and say the page couldn't be read."}`;
      const from = Math.max(0, Math.floor(Number(a.offset) || 0));
      if (from && from >= got.text.length) return `Error: the page is only ${got.text.length} characters long`;
      const part = got.text.slice(from, from + PAGE_CAP);
      const more = from + PAGE_CAP < got.text.length ? `\n… (cut off: ${got.text.length - from - PAGE_CAP} more characters; web_fetch with offset ${from + PAGE_CAP} reads on)` : "";
      return `URL: ${got.url}\n${got.title ? `Title: ${got.title}\n` : ""}${from ? `From character ${from} of ${got.text.length}\n` : ""}\n${part}${more}`;
    }
    return `Error: unknown tool ${call.name}`;
  } catch (e) {
    return `Error: ${(e as Error).message.split("\n")[0]}`;
  }
}

// ---- Memory: facts about the user every bot sees ----

export type Memory = { id: number; text: string; at: number; used?: number }; // used: last recalled or changed
const MEMORY_CAP = 200;
// Past MANY facts the prompt carries the IN_PROMPT most recently used, and recall searches the rest.
const MANY = 60, IN_PROMPT = 40;
const lastUsed = (m: Memory) => m.used ?? m.at;
export const memories = (db: Db): Memory[] => JSON.parse(db.getSetting("memories") ?? "[]");
const saveMemories = (db: Db, m: Memory[]) => db.setSetting("memories", JSON.stringify(m));
export function addMemory(db: Db, text: string): Memory {
  const m = memories(db);
  const t = text.replace(/\s+/g, " ").trim().slice(0, 500);
  const same = m.find((x) => x.text.toLowerCase() === t.toLowerCase());
  if (same) return same;
  const mem = { id: Math.max(0, ...m.map((x) => x.id)) + 1, text: t, at: Date.now() };
  saveMemories(db, [...m, mem].slice(-MEMORY_CAP));
  return mem;
}
export function removeMemory(db: Db, id: number): boolean {
  const m = memories(db);
  if (!m.some((x) => x.id === id)) return false;
  saveMemories(db, m.filter((x) => x.id !== id));
  forgetSuggestions(db);
  return true;
}
/** Changes a fact where it stands. Null when there's none with that number. */
export function updateMemory(db: Db, id: number, text: string): Memory | null {
  const m = memories(db), old = m.find((x) => x.id === id);
  if (!old) return null;
  const now = { ...old, text: text.replace(/\s+/g, " ").trim().slice(0, 500), used: Date.now() };
  saveMemories(db, m.map((x) => (x.id === id ? now : x)));
  forgetSuggestions(db);
  return now;
}

/** Saved facts matching a query, best first; marks them used so they come back into the prompt. */
export function recallMemories(db: Db, query: string, limit = 10): Memory[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  if (!words.length) return [];
  const m = memories(db);
  const hits = m
    .map((x) => ({ x, score: words.filter((w) => x.text.toLowerCase().includes(w)).length }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || lastUsed(b.x) - lastUsed(a.x))
    .slice(0, limit)
    .map((h) => h.x);
  const now = Date.now(), ids = new Set(hits.map((h) => h.id));
  if (hits.length) saveMemories(db, m.map((x) => (ids.has(x.id) ? { ...x, used: now } : x)));
  return hits;
}
export const SECRET = (t: string) => /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{1,4}\b/.test(t) || /password|passcode|\bpin\b|\bcvv\b/i.test(t);

export const memoryTools: Tool[] = [
  {
    type: "function",
    function: {
      name: "remember",
      description: "Save a lasting fact about the user (preferences, people, places, routines) so every chat knows it. One short fact per call.",
      parameters: { type: "object", properties: { fact: { type: "string" } }, required: ["fact"] },
    },
  },
  {
    type: "function",
    function: {
      name: "forget",
      description: "Delete a saved fact by its number, when it's wrong or the user asks.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "update_memory",
      description: "Change a saved fact by its number, when it has changed (a new address, a new favourite).",
      parameters: { type: "object", properties: { id: { type: "integer" }, fact: { type: "string" } }, required: ["id", "fact"] },
    },
  },
];
/** Offered only once there are more facts than the prompt shows. */
export const recallTool: Tool = {
  type: "function",
  function: {
    name: "recall",
    description: "Search the saved facts about the user that aren't listed in your instructions.",
    parameters: { type: "object", properties: { query: { type: "string", description: "Words to look for, like \"sister birthday\"" } }, required: ["query"] },
  },
};
export const MEMORY_TOOL_NAMES = new Set(["remember", "forget", "update_memory", "recall"]);
export const manyMemories = (db: Db) => memories(db).length > MANY;

/** The saved-facts part of the prompt. With a conversation it's built once and kept until the chat summary moves. */
export function memoryGuide(db: Db, conversationId?: number): string {
  const build = () => {
    const m = memories(db);
    const shown = m.length > MANY ? [...m].sort((a, b) => lastUsed(b) - lastUsed(a)).slice(0, IN_PROMPT).sort((a, b) => a.id - b.id) : m;
    const known = m.length ? `What you know about the user (#number: fact):\n${shown.map((x) => `#${x.id}: ${x.text}`).join("\n")}` : "You don't know any saved facts about the user yet.";
    const more = m.length > shown.length ? `\nThere are ${m.length - shown.length} more saved facts: search them with recall when something about the user might be there.` : "";
    return `${known}${more}\nWhen the user tells you something lasting about themselves (a preference, a person, a place, a routine) or asks you to remember something, save it with remember. Don't save one-off details, secrets, passwords or card numbers. If a saved fact is wrong, forget it; if it changed, update_memory.`;
  };
  return conversationId === undefined ? build() : db.frozenMemory(conversationId, build);
}

export function runMemoryTool(db: Db, call: ToolCall): string {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  if (call.name === "remember") {
    const fact = String(a.fact ?? "").trim();
    if (!fact) return "Error: fact is required";
    if (SECRET(fact)) return "Error: don't save card numbers, passwords or PINs.";
    const m = addMemory(db, fact);
    return `Saved as #${m.id}.`;
  }
  if (call.name === "forget") return removeMemory(db, Number(a.id)) ? "Forgotten." : `Error: no saved fact #${a.id}`;
  if (call.name === "update_memory") {
    const fact = String(a.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!fact) return "Error: fact is required; to delete a fact use forget";
    if (SECRET(fact)) return "Error: don't save card numbers, passwords or PINs.";
    return updateMemory(db, Number(a.id), fact) ? `Updated #${a.id}.` : `Error: no saved fact #${a.id}; save it with remember instead`;
  }
  if (call.name === "recall") {
    const hits = recallMemories(db, String(a.query ?? ""));
    return hits.length ? hits.map((x) => `#${x.id}: ${x.text}`).join("\n") : "No saved fact matches that. Ask the user if it matters.";
  }
  return `Error: unknown tool ${call.name}`;
}
