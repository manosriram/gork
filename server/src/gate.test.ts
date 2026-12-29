import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./db";
import { forgetSelf, ownHost } from "./gate";
import { tokenFor } from "./agents/mcpserve";
import { createServer } from "./main";
import { filesDir } from "./phone";
import { setTailscale, tailscale } from "./remote";

const real = tailscale, data = process.env.GORK_DATA, dir = mkdtempSync(join(tmpdir(), "gork-gate-"));
let server: ReturnType<typeof createServer>, base = "";
beforeAll(() => {
  process.env.GORK_DATA = dir;
  forgetSelf();
  setTailscale(async () => JSON.stringify({ BackendState: "Running", Self: { TailscaleIPs: ["100.91.0.1"], UserID: 7 }, User: { "7": { LoginName: "me@example.com" } } }));
  server = createServer(openDb(":memory:", { starters: true }), { hostname: "127.0.0.1", port: 0, scheduler: false });
  base = server.url.href.replace(/\/$/, "");
});
afterAll(() => {
  server.stop(true);
  setTailscale(real);
  forgetSelf();
  if (data === undefined) delete process.env.GORK_DATA; else process.env.GORK_DATA = data;
  rmSync(dir, { recursive: true, force: true });
});
const status = async (path: string, headers: Record<string, string>, method = "GET") => (await fetch(base + path, { method, headers })).status;

test("only names that can't be someone's website count as Gork's", () => {
  for (const h of ["127.0.0.1:7777", "localhost", "homelab:7790", "100.91.0.1:7790", "[::1]:7777", "homelab.tail1234.ts.net", "box.local"]) expect(ownHost(h)).toBe(true);
  for (const h of [null, "", "evil.example", "127.0.0.1.evil.example:7777", "evil.ts.net.example"]) expect(ownHost(h)).toBe(false);
  process.env.GORK_HOSTS = "gork.example.com, other.example";
  expect(ownHost("gork.example.com:443")).toBe(true);
  delete process.env.GORK_HOSTS;
});

test("DNS rebinding and other sites are refused; Gork's page, the Android app and curl aren't", async () => {
  expect(await status("/api/bots", { host: "evil.example" })).toBe(403);
  expect(await status("/api/bots", {})).toBe(200);
  const post = (origin?: string, more = {}) => status("/api/bots/gork/conversations", { ...(origin ? { origin } : {}), ...more }, "POST");
  expect(await post()).toBe(201); // no browser: no Origin
  expect(await post(base)).toBe(201);
  expect(await post("https://evil.example")).toBe(403);
  expect(await post("null")).toBe(403);
  expect(await post("http://127.0.0.1:1")).toBe(403); // another server on this machine
  expect(await post("https://homelab.tail1.ts.net", { host: "homelab.tail1.ts.net" })).toBe(201);
  expect(await status("/api/events?client=phone", { "sec-fetch-site": "cross-site" })).toBe(403);
  // A link to Gork on another site opens the page, but never the API or a frame.
  const visit = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  expect(await status("/job/1", visit)).not.toBe(403);
  expect(await status("/job/1", { ...visit, "sec-fetch-dest": "iframe" })).toBe(403);
  for (const p of ["/api/bots", "/api/files/x", "/mcp/x", "//api/bots", "/job/../api/bots"]) expect([p, await status(p, visit)]).not.toEqual([p, 200]);
  // Google's sign-in comes back from Google's site.
  expect(await status("/api/google/callback?error=access_denied", { "sec-fetch-site": "cross-site" })).toBe(200);
});

test("through tailscale serve, only the owner gets in", async () => {
  const via = (login?: string, more = {}) => status("/api/bots", { "x-forwarded-for": "100.64.0.2", ...(login ? { "tailscale-user-login": login } : {}), ...more });
  expect(await via("me@example.com")).toBe(200);
  expect(await via("Me@Example.com")).toBe(200);
  expect(await via("friend@example.com")).toBe(403);
  expect(await via()).toBe(403); // a tagged device, or another proxy
  expect(await via("me@example.com", { "tailscale-funnel-request": "?1" })).toBe(403);
  expect(await via("me@example.com", { "x-forwarded-for": "100.91.0.1" })).toBe(403); // this machine's own browser going round
});

test("agent CLIs' tools are never reachable through a proxy", async () => {
  const token = tokenFor("gate");
  const list = (headers: object) => fetch(`${base}/mcp/${token}`, { method: "POST", headers: { ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  expect((await list({})).status).toBe(200);
  expect((await list({ "x-forwarded-for": "100.64.0.2", "tailscale-user-login": "me@example.com" })).status).toBe(403);
});

test("a saved file downloads; it can't run as Gork's page", async () => {
  mkdirSync(filesDir(), { recursive: true });
  writeFileSync(join(filesDir(), "123-résumé \"x\".html"), "<script>1</script>");
  const r = await fetch(`${base}/api/files/${encodeURIComponent("123-résumé \"x\".html")}`);
  expect(r.status).toBe(200);
  expect(r.headers.get("content-disposition")).toBe(`attachment; filename="r_sum_ _x_.html"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22x%22.html`);
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("content-security-policy")).toContain("sandbox");
});
