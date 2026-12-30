import { afterAll, expect, test } from "bun:test";
import { openDb } from "./db";
import { createServer } from "./main";
import { allowed, clearWhoisCache, setTailscale, tailnet, tailscale } from "./remote";

const real = tailscale;
afterAll(() => setTailscale(real));
const me = { ip: "100.91.0.1", userId: 7, login: "me@example.com" };

test("reads this machine's tailnet address and owner", async () => {
  setTailscale(async () => JSON.stringify({ BackendState: "Running", Self: { TailscaleIPs: ["100.91.0.1", "fd7a::1"], UserID: 7 }, User: { "7": { LoginName: "me@example.com" } } }));
  expect(await tailnet()).toEqual(me);
  setTailscale(async () => JSON.stringify({ BackendState: "Stopped", Self: {} }));
  expect(await tailnet()).toBeNull();
  setTailscale(async () => null); // not installed
  expect(await tailnet()).toBeNull();
});

test("lets in this machine and the owner's devices, nobody else", async () => {
  clearWhoisCache();
  const owners: Record<string, number> = { "100.64.0.2": 7, "100.64.0.3": 99 };
  setTailscale(async (args) => (owners[args[2]] ? JSON.stringify({ Node: { User: owners[args[2]] } }) : null));
  expect(await allowed(me, "127.0.0.1")).toBe(true);
  expect(await allowed(me, "::ffff:127.0.0.1")).toBe(true);
  expect(await allowed(me, "100.64.0.2")).toBe(true); // my phone
  expect(await allowed(me, "::ffff:100.64.0.2")).toBe(true);
  expect(await allowed(me, "100.64.0.3")).toBe(false); // someone shared into my tailnet
  expect(await allowed(me, "192.168.1.20")).toBe(false); // whois fails: not on the tailnet
  expect(await allowed(null, "100.64.0.2")).toBe(false);
  expect(await allowed(me, undefined)).toBe(false);
});

test("a guarded listener refuses strangers with 403 and serves the owner", async () => {
  let ok = false;
  const db = openDb(":memory:", { starters: true });
  const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false, guard: async () => ok });
  try {
    expect((await fetch(`${server.url}api/bots`)).status).toBe(403);
    ok = true;
    expect((await fetch(`${server.url}api/bots`)).status).toBe(200);
    expect(await (await fetch(`${server.url}api/remote`)).json()).toEqual({ enabled: false, host: expect.any(String) });
  } finally {
    server.stop(true);
  }
});

test("Google sign-in only starts from the computer the server runs on", async () => {
  const db = openDb(":memory:", { starters: true });
  const server = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
  try {
    const r = await fetch(`${server.url}api/google/connect`, { method: "POST", headers: { host: `100.91.0.1:${server.port}` } });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain("Connect Google from the computer Gork runs on");
    // A remote app may bring its own loopback return address, and only that.
    const post = (redirect: string) => fetch(`${server.url}api/google/connect`, { method: "POST", headers: { host: `100.91.0.1:${server.port}` }, body: JSON.stringify({ redirect }) });
    expect((await (await post("http://evil.example/cb")).json()).error).toContain("redirect must be");
    expect((await (await post("http://127.0.0.1:51234/google")).json()).error ?? "").not.toContain("computer Gork runs on");
  } finally {
    server.stop(true);
  }
});
