import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { openDb } from "./db";
import { driveHttp, query, runDriveTool } from "./drive";
import { approvals, gatus, gatusHttp } from "./shell";

const realDrive = driveHttp.fetch, realGatus = gatusHttp.fetch;
afterEach(() => ((driveHttp.fetch = realDrive), (gatusHttp.fetch = realGatus)));
beforeAll(() => ((process.env.GORK_COPYPARTY_URL = "http://cp:3923"), (process.env.GORK_COPYPARTY_PASS = "pw")));
afterAll(() => (delete process.env.GORK_COPYPARTY_URL, delete process.env.GORK_COPYPARTY_PASS));

const call = (args: object) => ({ id: "c1", name: "drive", arguments: JSON.stringify(args) }) as any;

test("drive: builds copyparty's search language", () => {
  expect(query({ name: "*lease*", path: "/docs/", min_mb: 2, after: "2025-01-01", tags: { artist: "*raja*", "bad key;": "x" } }))
    .toBe('name like "*lease*" and path like "docs*" and size >= 2 and date >= 2025-01-01 and artist like "*raja*"');
});

test("drive: a search the file server gave up on says to narrow it, not a raw 500", async () => {
  driveHttp.fetch = async () => new Response("<pre>OperationalError('interrupted') URL: /?srch", { status: 500 });
  const db = openDb(":memory:", { starters: true });
  const out = await runDriveTool(db.bot("gork")!, call({ action: "search", name: "*lease*" }), 1, () => {});
  expect(out.result).toStartWith("Error: the file server gave up on that search: it took too long");
  expect(out.result).toContain("search under a folder");
});

test("drive: search reads hits, share finds folders, delete waits for a yes even in Auto mode", async () => {
  const seen: { url: string; method: string; body?: string; pw?: string }[] = [];
  driveHttp.fetch = async (url: string, init?: RequestInit) => {
    seen.push({ url, method: init?.method ?? "GET", body: init?.body as string, pw: (init?.headers as any)?.PW });
    if (url.endsWith("?srch")) return Response.json({ hits: [{ rp: "docs/My%20Lease.pdf", sz: 2_500_000, ts: 1767225600, tags: {} }], trunc: false });
    if (url.endsWith("/docs/?ls")) return Response.json({ dirs: [{ href: "Taxes%202025/", ts: 1 }], files: [] });
    if (url.endsWith("?share")) return new Response("created share: http://cp:3923/shr/abc/", { status: 201 });
    if (url.endsWith("?delete")) return new Response("deleted 1 file");
    if (url.endsWith("?shares")) return new Response(`<tbody><tr><td><a href="/shr/k1/?qr">qr</a> <a href="/shr/k1/">k1</a></td><td>delete</td><td>yes</td><td><a href="/fs">/fs</a></td><td>rg</td><td><div>a.txt</div></td><td>manoa</td><td>1</td><td>2</td><td>59.9</td><td>1.0</td><td></td></tr></tbody>`);
    return new Response("no", { status: 404 });
  };
  const db = openDb(":memory:", { starters: true });
  const bot = { ...db.bot("gork")!, auto_mode: true };
  const run = (a: object) => runDriveTool(bot, call(a), 1, () => {});

  expect((await run({ action: "search", name: "*lease*" })).result).toContain("- docs/My Lease.pdf (2.5 MB, 2026-01-01)");
  expect(seen[0].pw).toBe("pw");

  const share = await run({ action: "share", path: "docs/Taxes 2025", expires_hours: 2 });
  expect(share.result).toContain("Link: http://cp:3923/shr/abc/");
  expect(JSON.parse(seen.at(-1)!.body!)).toMatchObject({ vp: ["/docs/Taxes 2025/"], exp: "120", perms: ["read", "get"] });
  expect((await run({ action: "share", path: "docs/nope.pdf" })).result).toContain("doesn't exist");

  expect((await run({ action: "shares" })).result).toBe("1 share(s):\n- k1: /fs/a.txt, password, 1.0 h left");

  const del = run({ action: "delete", paths: ["/docs/old.pdf"] });
  while (!approvals.list().length) await Bun.sleep(2);
  expect(approvals.list()[0].command).toContain("/docs/old.pdf");
  approvals.answer(approvals.list()[0].id, false);
  expect((await del).result).toContain("did not approve");
  expect(seen.some((s) => s.url.endsWith("?delete"))).toBe(false);
});

test("drive: share expiry uses whole minutes and reports the duration actually sent", async () => {
  const shares: string[] = [];
  driveHttp.fetch = async (url: string, init?: RequestInit) => {
    if (url.endsWith("/docs/?ls")) return Response.json({ dirs: [], files: [{ href: "a.txt", ts: 1 }] });
    if (url.endsWith("?share")) {
      shares.push(JSON.parse(String(init?.body)).exp);
      return new Response("created share: http://cp:3923/shr/abc/", { status: 201 });
    }
    return new Response("no", { status: 404 });
  };
  const db = openDb(":memory:", { starters: true });
  const bot = { ...db.bot("gork")!, auto_mode: true };
  const run = (expires_hours?: unknown) => runDriveTool(bot, call({ action: "share", path: "docs/a.txt", ...(expires_hours === undefined ? {} : { expires_hours }) }), 1, () => {});

  expect((await run()).result).toContain("stops working in 24 h");
  expect((await run(0)).result).toContain("never expires");
  expect((await run(1 / 60)).result).toContain("stops working in 1 min");
  expect((await run(0.02)).result).toContain("stops working in 2 min");
  expect((await run(1.01)).result).toContain("stops working in 61 min");
  expect(shares).toEqual(["1440", "", "1", "2", "61"]);
  for (const expires_hours of [-1, 0.01, "Infinity", "-Infinity", "NaN"]) expect((await run(expires_hours)).result).toMatch(/^Error: expires_hours/);
  expect(shares).toHaveLength(5);
});

test("server_health: Gatus shows what's down since when, what's flaky, and the rest", async () => {
  process.env.GORK_GATUS_URL = "http://gatus";
  const ok = (t: string) => ({ success: true, timestamp: t, duration: 120e6 });
  const bad = (t: string) => ({ success: false, timestamp: t, duration: 0, errors: ["connection refused"] });
  gatusHttp.fetch = async () => Response.json([
    { name: "stats", results: [ok("2026-12-16T10:00:00Z"), bad("2026-12-16T10:01:00Z"), bad("2026-12-16T10:02:00Z")] },
    { name: "immich", results: [bad("2026-12-16T10:00:00Z"), ok("2026-12-16T10:01:00Z")] },
    { name: "jellyfin", results: [ok("2026-12-16T10:00:00Z")] },
  ]);
  const r = (await gatus())!;
  expect(r).toMatch(/- stats: DOWN since 16 Dec(,| at) \d\d:\d\d \(connection refused\)/);
  expect(r).toContain("- immich: up, but 1 of the last 2 checks failed");
  expect(r).toContain("Up: jellyfin (120 ms)");
  delete process.env.GORK_GATUS_URL;
});
