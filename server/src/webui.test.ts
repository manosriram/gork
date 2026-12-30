import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripted } from "./agents/fakes/scripted";
import { openDb } from "./db";
import { createServer } from "./main";

const db = openDb(":memory:", { starters: true });
const go = Promise.withResolvers<void>();
let srv: ReturnType<typeof createServer>;
const at = (path: string, init?: RequestInit) => fetch(new URL(path, srv.url), init);
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "gork-web-"));
  writeFileSync(join(dir, "index.html"), "<title>Gork</title>");
  writeFileSync(join(dir, "app.js"), "1");
  writeFileSync(join(dir, "..", "gork-secret.txt"), "no");
  process.env.GORK_WEB = dir;
  srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, engine: scripted(async function* () { yield { text: "Half" }; await go.promise; yield { text: " way" }; }) });
});
afterAll(() => (delete process.env.GORK_WEB, srv.stop(true)));

test("the web page is served at its own addresses, and nothing outside its folder", async () => {
  for (const p of ["/", "/job/12", "/settings"]) expect(await (await at(p)).text()).toBe("<title>Gork</title>");
  const js = await at("/app.js");
  expect(js.headers.get("content-type")).toContain("javascript");
  expect(js.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect((await at("/missing.js")).status).toBe(404);
  expect((await at("/..%2Fgork-secret.txt")).status).toBe(404);
  expect((await at("/api/nope")).status).toBe(404);
  expect(await (await at("/api/nope")).json()).toEqual({ error: "Not found" });
  expect((await at("/", { headers: { host: "evil.example.com" } })).status).toBe(403);
});

test("a page opened part-way through a reply gets it from its start", async () => {
  const c = db.createConversation("mail");
  expect((await at(`/api/conversations/${c.id}/live`)).status).toBe(404);
  const reply = (await at(`/api/conversations/${c.id}/messages`, { method: "POST", body: JSON.stringify({ content: "hi" }) })).text();
  await Bun.sleep(30);
  const late = at(`/api/conversations/${c.id}/live`).then((r) => r.text());
  await Bun.sleep(30);
  go.resolve();
  const events = (await late).split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
  expect(events[0].user.content).toBe("hi");
  expect(events.filter((e) => e.delta).map((e) => e.delta)).toEqual(["Half", " way"]);
  expect(events.at(-1).done.content).toBe("Half way");
  await reply;
  expect((await at(`/api/conversations/${c.id}/live`)).status).toBe(404);
});

test("a sign-in finished on another device: the pasted address must carry its code", async () => {
  const paste = async (url: string) => (await (await at("/api/google/finish", { method: "POST", body: JSON.stringify({ url }) })).json()).error as string;
  expect(await paste("nonsense")).toContain("isn't the address");
  expect(await paste("http://127.0.0.1:7777/api/google/callback?error=access_denied")).toBe("You cancelled the sign-in.");
  expect(await paste("http://127.0.0.1:7777/api/google/callback?state=x&code=y")).not.toContain("isn't the address"); // an unknown state, refused by the sign-in itself
});

test("one chat can be asked for by its id, an incognito one too", async () => {
  const c = db.createConversation("mail", "Secret", true);
  expect(await (await at(`/api/conversations/${c.id}`)).json()).toMatchObject({ id: c.id, title: "Secret", incognito: true, state: "done", helpers: [] });
  expect((await at("/api/conversations/9999")).status).toBe(404);
  expect((await at("/api/conversations/x")).status).toBe(404);
});
