import { afterEach, expect, test } from "bun:test";
import { openDb } from "./db";
import { htmlToText, manyMemories, memoryGuide, runMemoryTool, runWebTool, webHttp, webSecrets, webTools } from "./web";

const realFetch = webHttp.fetch, realGet = webSecrets.get;
afterEach(() => {
  webHttp.fetch = realFetch;
  webSecrets.get = realGet;
});
const call = (name: string, args: object) => ({ id: "c1", name, arguments: JSON.stringify(args) });

test("page text drops scripts and styles and keeps blocks on their own lines", async () => {
  const r = await htmlToText(`<title>A &amp; B</title><style>x{}</style><h1>Shows</h1><script>x()</script><p>Fri <b>21:00</b></p><li>One</li>`);
  expect(r).toEqual({ title: "A & B", text: "Shows\nFri 21:00\nOne" });
});

test("web_search sends the key and query, and lists results", async () => {
  let seen: { url: string; key: string | null } | undefined;
  webSecrets.get = async () => "k1";
  webHttp.fetch = async (url, init) => {
    seen = { url, key: new Headers(init?.headers).get("x-subscription-token") };
    return Response.json({ web: { results: [{ title: "<strong>PVR</strong> Forum", url: "https://pvr.example/forum", description: "Shows today", age: "2 hours ago" }] } });
  };
  const out = await runWebTool(call("web_search", { query: "pvr forum", country: "in", freshness: "day" }));
  expect(seen?.key).toBe("k1");
  expect(seen?.url).toContain("q=pvr+forum");
  expect(seen?.url).toContain("country=IN");
  expect(seen?.url).toContain("freshness=pd");
  expect(out).toBe("1. PVR Forum\nhttps://pvr.example/forum · 2 hours ago\nShows today");
});

test("web_search is only offered with a key, and a refused key says so", async () => {
  expect(webTools(false).map((t) => t.function.name)).toEqual(["web_fetch"]);
  webSecrets.get = async () => "bad";
  webHttp.fetch = async () => new Response("", { status: 401 });
  expect(await runWebTool(call("web_search", { query: "x" }))).toContain("key was refused");
});

test("web_fetch reads text, refuses local addresses and doesn't fight blocks", async () => {
  webHttp.fetch = async (url) => new Response(`<title>T</title><p>Hello</p>`, { headers: { "content-type": "text/html" } });
  expect(await runWebTool(call("web_fetch", { url: "example.com/a" }))).toContain("Title: T\n\nHello");
  for (const url of ["http://127.0.0.1:7777/api/bots", "http://localhost/x", "http://192.168.1.4/", "http://10.0.0.1/"])
    expect(await runWebTool(call("web_fetch", { url }))).toContain("local network");
  expect(await runWebTool(call("web_fetch", { url: "file:///etc/passwd" }))).toContain("only http(s)");
  webHttp.fetch = async () => new Response("blocked", { status: 403 });
  expect(await runWebTool(call("web_fetch", { url: "https://example.com" }))).toContain("Don't work around it");
});

test("memory: remember, see it in every chat, forget; no secrets", () => {
  const db = openDb(":memory:", { starters: true });
  expect(runMemoryTool(db, call("remember", { fact: "Usual cinema is PVR Forum South" }))).toBe("Saved as #1.");
  expect(runMemoryTool(db, call("remember", { fact: "usual cinema is pvr forum south" }))).toBe("Saved as #1."); // no duplicates
  expect(memoryGuide(db)).toContain("#1: Usual cinema is PVR Forum South");
  expect(runMemoryTool(db, call("remember", { fact: "Card is 4242 4242 4242 4242" }))).toContain("don't save");
  expect(runMemoryTool(db, call("remember", { fact: "My PIN is 1234" }))).toContain("don't save");
  expect(runMemoryTool(db, call("forget", { id: 1 }))).toBe("Forgotten.");
  expect(runMemoryTool(db, call("forget", { id: 1 }))).toContain("no saved fact");
  expect(memoryGuide(db)).toContain("don't know any saved facts");
});

test("memory: facts change in place; past 60 the prompt keeps the 40 most used and recall finds the rest", () => {
  const db = openDb(":memory:", { starters: true });
  runMemoryTool(db, call("remember", { fact: "Lives in Indiranagar" }));
  expect(runMemoryTool(db, call("update_memory", { id: 1, fact: "Lives in Koramangala" }))).toBe("Updated #1.");
  expect(runMemoryTool(db, call("update_memory", { id: 1, fact: "Password is hunter2" }))).toContain("don't save");
  expect(runMemoryTool(db, call("update_memory", { id: 9, fact: "x" }))).toContain("no saved fact #9");
  expect(memoryGuide(db)).toContain("#1: Lives in Koramangala");

  for (let i = 2; i <= 70; i++) runMemoryTool(db, call("remember", { fact: `Fact number ${i}` }));
  runMemoryTool(db, call("remember", { fact: "Sister Priya's birthday is 4 March" }));
  expect(manyMemories(db)).toBe(true);
  // Equal timestamps sort by recency of use: make #1 old so it drops out of the prompt.
  db.setSetting("memories", JSON.stringify(JSON.parse(db.getSetting("memories")!).map((m: any) => (m.id === 1 ? { ...m, at: 1, used: undefined } : m))));
  const g = memoryGuide(db);
  expect(g.match(/^#\d+:/gm)).toHaveLength(40);
  expect(g).not.toContain("Koramangala");
  expect(g).toContain("31 more saved facts: search them with recall");
  expect(runMemoryTool(db, call("recall", { query: "where do I live" }))).toBe("#1: Lives in Koramangala");
  expect(memoryGuide(db)).toContain("Koramangala"); // recalled, so it's back among the most used
  expect(runMemoryTool(db, call("recall", { query: "dentist" }))).toContain("No saved fact");
});

test("a chat's memory block stays put until its summary moves, so the prompt cache holds", () => {
  const db = openDb(":memory:", { starters: true });
  const c = db.createConversation("gork");
  runMemoryTool(db, call("remember", { fact: "Likes window seats" }));
  const first = memoryGuide(db, c.id);
  runMemoryTool(db, call("remember", { fact: "Vegetarian" }));
  expect(memoryGuide(db, c.id)).toBe(first); // the tool result already told the model
  expect(memoryGuide(db)).toContain("Vegetarian");
  db.setSummary(c.id, "earlier stuff", 5);
  expect(memoryGuide(db, c.id)).toContain("Vegetarian");
});

test("web_fetch keeps the article and drops the menus, header, footer and sidebars", async () => {
  const r = await htmlToText(`<title>News</title><nav><a>Home</a><a>Sport</a></nav><header>Site name</header><div>Cookie banner</div><main><h1>Launch moved</h1><p>The launch is now on Friday.</p><aside>Related: other launches</aside></main><footer>© 2026</footer>`);
  expect(r.text).toBe("Launch moved\nThe launch is now on Friday.");
  // No <article> or <main>: the whole body, still without its chrome.
  expect((await htmlToText(`<nav>Menu</nav><p>Body text</p><footer>Foot</footer>`)).text).toBe("Body text");
});

test("web_fetch reads past the cut with offset, from the same fetch", async () => {
  let fetches = 0;
  const long = Array.from({ length: 800 }, (_, i) => `<p>Paragraph number ${i} of a long article.</p>`).join("");
  webHttp.fetch = async () => (fetches++, new Response(`<title>Long</title><article>${long}</article>`, { headers: { "content-type": "text/html" } }));
  const cache = new Map();
  const first = await runWebTool(call("web_fetch", { url: "https://example.com/long" }), { cache });
  expect(first).toContain("web_fetch with offset 15000 reads on");
  expect(first).not.toContain("Paragraph number 700");
  const next = await runWebTool(call("web_fetch", { url: "https://example.com/long", offset: 15000 }), { cache });
  expect(next).toContain("From character 15000");
  expect(next).toContain("Paragraph number 700");
  expect(fetches).toBe(1); // one fetch per page per turn
  expect(await runWebTool(call("web_fetch", { url: "https://example.com/long", offset: 999999 }), { cache })).toMatch(/^Error: the page is only/);
});

test("web_fetch pretty-prints JSON and sends a browser's language", async () => {
  let lang: string | null = null;
  webHttp.fetch = async (_u, init) => ((lang = new Headers(init?.headers).get("accept-language")), Response.json({ a: 1, b: [2] }));
  expect(await runWebTool(call("web_fetch", { url: "https://api.example.com/x" }))).toContain('{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
  expect(lang).toMatch(/^[a-z]{2}-[A-Z]{2},en;q=0.9$/);
});

test("a page with no text without JavaScript points to the browser, or to the snippets for a bot without one", async () => {
  webHttp.fetch = async () => new Response(`<title>App</title><div id=root></div><script src=app.js></script>`, { headers: { "content-type": "text/html" } });
  expect(await runWebTool(call("web_fetch", { url: "https://spa.example.com" }), { browser: true })).toContain("Open it with browser_open");
  expect(await runWebTool(call("web_fetch", { url: "https://spa.example.com" }))).toContain("Answer from the search snippets");
  webHttp.fetch = async () => new Response("", { status: 403 });
  expect(await runWebTool(call("web_fetch", { url: "https://blocked.example.com" }))).toContain("answer from the search snippets");
});

test("web_fetch reads a PDF's text", async () => {
  if (!Bun.which("pdftotext") && !Bun.which("gs")) return; // needs poppler or ghostscript, like pdf_tool
  // A one-page PDF saying "Hello PDF".
  const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 40 Td (Hello PDF) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
  webHttp.fetch = async () => new Response(pdf, { headers: { "content-type": "application/pdf" } });
  expect(await runWebTool(call("web_fetch", { url: "https://example.com/menu.pdf" }))).toContain("Hello PDF");
});

test("web_search takes a count and offset, and news search dates each result", async () => {
  let url = "";
  webSecrets.get = async () => "k";
  webHttp.fetch = async (u) => ((url = u), Response.json({ results: [{ title: "Starship flies", url: "https://news.example/a", description: "It flew.", page_age: "2026-12-15T08:00:00", age: "1 day ago", meta_url: { hostname: "news.example" } }] }));
  const out = await runWebTool(call("web_search", { query: "spacex", type: "news", count: 50, offset: 2 }));
  expect(url).toContain("/res/v1/news/search?");
  expect(url).toContain("count=20");
  expect(url).toContain("offset=2");
  expect(out).toBe("1. Starship flies\nhttps://news.example/a · 2026-12-15 (1 day ago) · news.example\nIt flew.");
});
