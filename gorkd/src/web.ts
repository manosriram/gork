import type { Db } from "./db";
import type { Tool, ToolCall } from "./llm";
import { secrets } from "./secrets";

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

/** Visible text of an HTML page: scripts, styles and hidden bits dropped, whitespace squeezed. */
export async function htmlToText(html: string): Promise<{ title: string; text: string }> {
  let title = "";
  const parts: string[] = [];
  let skip = 0;
  const SKIP = "script,style,noscript,svg,template,iframe,head,title";
  const BLOCK = "p,div,li,tr,h1,h2,h3,h4,h5,h6,br,section,article,header,footer,td,th,blockquote,pre";
  await new HTMLRewriter()
    .on("title", { text: (t) => void (title += t.text) })
    .on(SKIP, { element: (e) => { skip++; e.onEndTag(() => void skip--); } })
    .on(BLOCK, { element: () => void parts.push("\n") })
    .onDocument({ text: (t) => void (skip || parts.push(t.text)) })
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

// Pages on this machine or the local network are off limits: a page could otherwise send a bot to gorkd itself.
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
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    },
  },
];
export const WEB_TOOL_NAMES = new Set(["web_search", "web_fetch"]);

export const WEB_GUIDE = (hasKey: boolean) =>
  hasKey
    ? "For facts, news, prices, showtimes or anything current, use web_search first, then web_fetch a result if the snippet isn't enough. Open the browser only to act on a site (book, fill a form) or when a page needs JavaScript. Say which site each fact came from."
    : "web_search isn't set up (the user can add a Brave Search key in Settings). Use web_fetch for pages you know.";

export async function runWebTool(call: ToolCall): Promise<string> {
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
      const p = new URLSearchParams({ q, count: "8" });
      if (typeof a.country === "string" && /^[a-z]{2}$/i.test(a.country)) p.set("country", a.country.toUpperCase());
      const fresh = ({ day: "pd", week: "pw", month: "pm", year: "py" } as Record<string, string>)[a.freshness];
      if (fresh) p.set("freshness", fresh);
      const r = await webHttp.fetch(`https://api.search.brave.com/res/v1/web/search?${p}`, { headers: { accept: "application/json", "x-subscription-token": key } });
      if (r.status === 401 || r.status === 403) return "Error: the Brave Search key was refused. Ask the user to check it in Settings.";
      if (r.status === 429) return "Error: Brave Search rate limit reached. Wait a bit or use the browser.";
      if (!r.ok) return `Error: search failed (${r.status})`;
      const j: any = await r.json();
      const results = (j.web?.results ?? []) as any[];
      if (!results.length) return "No results.";
      const strip = (s: string) => String(s ?? "").replace(/<[^>]+>/g, "");
      return results.map((x, i) => `${i + 1}. ${strip(x.title)}\n${x.url}${x.age ? ` · ${x.age}` : ""}\n${strip(x.description)}`).join("\n\n");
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
      const r = await webHttp.fetch(url.href, { headers: { "user-agent": "Gork/0.1 (personal assistant)", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" }, redirect: "follow" });
      if (r.status === 403 || r.status === 429 || r.status === 503) return `Error: the site refused (${r.status}). Don't work around it; try another source or the browser.`;
      if (!r.ok) return `Error: ${r.status} ${r.statusText}`;
      const type = r.headers.get("content-type") ?? "";
      if (!/text|json|xml/.test(type)) return `Error: not a text page (${type || "unknown type"})`;
      const raw = (await r.text()).slice(0, BYTES_CAP);
      const { title, text } = /html/.test(type) ? await htmlToText(raw) : { title: "", text: raw };
      const body = text.length > PAGE_CAP ? text.slice(0, PAGE_CAP) + "\n… (cut off)" : text;
      return `URL: ${r.url}\n${title ? `Title: ${title}\n` : ""}\n${body || "(no readable text; the page probably needs JavaScript, so try the browser)"}`;
    }
    return `Error: unknown tool ${call.name}`;
  } catch (e) {
    return `Error: ${(e as Error).message.split("\n")[0]}`;
  }
}

// ---- Memory: facts about the user every bot sees ----

export type Memory = { id: number; text: string; at: number };
const MEMORY_CAP = 200;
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
  return true;
}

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
];
export const MEMORY_TOOL_NAMES = new Set(["remember", "forget"]);

export function memoryGuide(db: Db): string {
  const m = memories(db);
  const known = m.length ? `What you know about the user (#number: fact):\n${m.map((x) => `#${x.id}: ${x.text}`).join("\n")}` : "You don't know any saved facts about the user yet.";
  return `${known}\nWhen the user tells you something lasting about themselves (a preference, a person, a place, a routine) or asks you to remember something, save it with remember. Don't save one-off details, secrets, passwords or card numbers. If a saved fact is wrong, forget it.`;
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
    if (/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{1,4}\b/.test(fact) || /password|passcode|\bpin\b|\bcvv\b/i.test(fact)) return "Error: don't save card numbers, passwords or PINs.";
    const m = addMemory(db, fact);
    return `Saved as #${m.id}.`;
  }
  if (call.name === "forget") return removeMemory(db, Number(a.id)) ? "Forgotten." : `Error: no saved fact #${a.id}`;
  return `Error: unknown tool ${call.name}`;
}
