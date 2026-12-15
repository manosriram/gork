import { afterEach, expect, test } from "bun:test";
import { openDb } from "./db";
import { htmlToText, memoryGuide, runMemoryTool, runWebTool, webHttp, webSecrets, webTools } from "./web";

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
