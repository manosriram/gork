import { afterEach, beforeEach, expect, test } from "bun:test";
import { openDb, type Bot, type Db } from "./db";
import { calendarTools, freeSlots, finishGoogleSignIn, ghttp, googleAccounts, gsecrets, removeGoogleAccount, runCalendarTool, setGoogleClient, startGoogleSignIn } from "./google";
import { approvals } from "./shell";

// Fake keychain and a fake Google: token endpoint + a few Calendar endpoints.
const real = { ...ghttp }, realSecrets = { ...gsecrets };
let store: Map<string, string>;
let reqs: { method: string; url: string; body: any; auth?: string }[];
let refreshFails: boolean;
const idToken = (email: string) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;

beforeEach(() => {
  store = new Map();
  reqs = [];
  refreshFails = false;
  Object.assign(gsecrets, { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => store.delete(k) });
  Object.assign(ghttp, {
    fetch: async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const auth = (init.headers as any)?.authorization;
      reqs.push({ method: init.method ?? "GET", url, body, auth });
      const u = new URL(url);
      if (u.pathname === "/token") {
        if (body.grant_type === "authorization_code")
          return Response.json({ access_token: "at-" + body.code, expires_in: 3600, refresh_token: "rt-" + body.code, id_token: idToken(`${body.code}@gmail.com`), scope: body.code === "nocal" ? "openid email" : "openid email https://www.googleapis.com/auth/calendar" });
        if (refreshFails) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: "fresh-" + body.refresh_token, expires_in: 3600 });
      }
      if (u.pathname === "/revoke") return new Response(null, { status: 200 });
      if (u.pathname.endsWith("/calendarList")) return Response.json({ items: [{ id: "primary-id", primary: true }] });
      if (u.pathname.endsWith("/events") && init.method !== "POST") {
        const who = auth.includes("ann") ? "ann" : "bob";
        return Response.json({ items: [{ id: who + "1", summary: `${who}'s meeting`, start: { dateTime: who === "ann" ? "2026-12-19T15:00:00Z" : "2026-12-19T09:00:00Z" }, end: { dateTime: "2026-12-19T16:00:00Z" } }] });
      }
      if (u.pathname.endsWith("/events") && init.method === "POST") return Response.json({ id: "new1", ...body });
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      if (u.pathname.includes("/events/")) return Response.json({ id: "e1", summary: "Dentist", start: { dateTime: "2026-12-20T10:00:00Z" }, end: { dateTime: "2026-12-20T11:00:00Z" } });
      return Response.json({ error: { message: "not faked: " + url } }, { status: 500 });
    },
  });
});
afterEach(() => {
  Object.assign(ghttp, real);
  Object.assign(gsecrets, realSecrets);
});

async function connect(db: Db, who: string) {
  const url = new URL(await startGoogleSignIn("http://127.0.0.1:7777/api/google/callback"));
  return finishGoogleSignIn(db, url.searchParams.get("state")!, who);
}
async function withAccounts() {
  const db = openDb(":memory:", { starters: true });
  expect(await setGoogleClient({ client_id: "123-abc.apps.googleusercontent.com", client_secret: "s3cret" })).toBeNull();
  await connect(db, "ann");
  await connect(db, "bob");
  return db;
}
const gork = (db: Db, patch: Partial<Bot> = {}) => ({ ...db.bots().find((b) => b.is_master)!, ...patch });
const call = (name: string, args: object) => ({ id: "c" + Math.random(), name, arguments: JSON.stringify(args) });

test("client is validated; sign-in uses PKCE and offline access, and several accounts can connect", async () => {
  expect(await setGoogleClient({ client_id: "nope", client_secret: "x" })).toContain("apps.googleusercontent.com");
  expect(await setGoogleClient({ client_id: "1-a.apps.googleusercontent.com" })).toContain("client_secret");
  const db = openDb(":memory:", { starters: true });
  await expect(startGoogleSignIn("http://x/cb")).rejects.toThrow("client ID");
  await setGoogleClient({ client_id: "1-a.apps.googleusercontent.com", client_secret: "s" });
  const url = new URL(await startGoogleSignIn("http://127.0.0.1:7777/api/google/callback"));
  const q = url.searchParams;
  expect([q.get("client_id"), q.get("access_type"), q.get("code_challenge_method"), q.get("redirect_uri")]).toEqual(["1-a.apps.googleusercontent.com", "offline", "S256", "http://127.0.0.1:7777/api/google/callback"]);
  expect(q.get("scope")).toContain("auth/calendar");
  expect(q.get("scope")!.split(" ")).toContain("https://www.googleapis.com/auth/drive");
  expect(await finishGoogleSignIn(db, q.get("state")!, "ann")).toBe("ann@gmail.com");
  // The verifier sent to Google hashes to the challenge in the URL.
  const verifier = reqs.find((r) => r.body?.grant_type === "authorization_code")!.body.code_verifier;
  expect(Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url")).toBe(q.get("code_challenge"));
  await expect(finishGoogleSignIn(db, q.get("state")!, "ann")).rejects.toThrow("expired"); // a state works once
  await connect(db, "bob");
  expect(googleAccounts(db).map((a) => a.email)).toEqual(["ann@gmail.com", "bob@gmail.com"]);
  expect(store.get("google:bob@gmail.com")).toBe("rt-bob");
  expect(await removeGoogleAccount(db, "bob@gmail.com")).toBe(true);
  expect(store.has("google:bob@gmail.com")).toBe(false);
  expect(reqs.some((r) => r.url.includes("/revoke"))).toBe(true);
});

test("events from every account come back in time order; local times carry the time zone", async () => {
  const db = await withAccounts();
  expect(calendarTools(db).map((t) => t.function.name)).toEqual(["calendar_events", "calendar_busy", "calendar_free_slots", "calendar_respond", "calendar_create", "calendar_update", "calendar_delete"]);
  const r = await runCalendarTool(db, gork(db), call("calendar_events", { from: "2026-12-19", to: "2026-12-20" }), 1, () => {});
  const lines = r.result.split("\n");
  expect(lines[0]).toContain("bob's meeting");
  expect(lines[1]).toContain("ann's meeting");
  const c = await runCalendarTool(db, gork(db), call("calendar_create", { account: "ann@gmail.com", title: "Gym", start: "2026-12-21T07:00", end: "2026-12-21T08:00" }), 1, () => {});
  expect(c.card?.status).toBe("done");
  const post = reqs.findLast((x) => x.method === "POST" && x.url.includes("/events"))!;
  expect(post.body.start).toEqual({ dateTime: "2026-12-21T07:00:00", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  expect(post.url).not.toContain("sendUpdates");
  expect(approvals.list()).toEqual([]); // no guests: no question
});

test("inviting guests and deleting ask first (unless auto mode); bad input is an error", async () => {
  const db = await withAccounts();
  const p = runCalendarTool(db, gork(db), call("calendar_create", { account: "ann@gmail.com", title: "Lunch", start: "2026-12-21T13:00", end: "2026-12-21T14:00", guests: ["sam@x.com"] }), 1, () => {});
  while (!approvals.list().length) await Bun.sleep(2);
  expect(approvals.list()[0]).toMatchObject({ kind: "calendar" });
  expect(approvals.list()[0].command).toContain("Invites: sam@x.com");
  approvals.answer(approvals.list()[0].id, true);
  expect((await p).card?.status).toBe("done");
  expect(reqs.findLast((x) => x.method === "POST" && x.url.includes("/events"))!.url).toContain("sendUpdates=all");

  const d = runCalendarTool(db, gork(db), call("calendar_delete", { account: "ann@gmail.com", event_id: "e1" }), 1, () => {});
  while (!approvals.list().length) await Bun.sleep(2);
  expect(approvals.list()[0].command).toContain("Dentist");
  approvals.answer(approvals.list()[0].id, false);
  expect((await d).card?.status).toBe("denied");
  expect(reqs.some((x) => x.method === "DELETE")).toBe(false);
  await runCalendarTool(db, gork(db, { auto_mode: true }), call("calendar_delete", { account: "ann@gmail.com", event_id: "e1" }), 1, () => {});
  expect(reqs.some((x) => x.method === "DELETE")).toBe(true);

  expect((await runCalendarTool(db, gork(db), call("calendar_create", { account: "ann@gmail.com", title: "x", start: "tomorrow", end: "later" }), 1, () => {})).result).toContain("Error");
  expect((await runCalendarTool(db, gork(db), call("calendar_events", { account: "zed@gmail.com", from: "2026-12-19", to: "2026-12-20" }), 1, () => {})).result).toContain("unknown account");
  expect(approvals.list()).toEqual([]);
});

test("a revoked sign-in marks the account for reconnecting", async () => {
  const db = await withAccounts();
  refreshFails = true;
  // Sign-in caches an access token for an hour; removing the account drops it, so the next call must refresh.
  await removeGoogleAccount(db, "bob@gmail.com");
  store.set("google:bob@gmail.com", "rt-bob");
  db.setSetting("google_accounts", JSON.stringify([...googleAccounts(db), { email: "bob@gmail.com" }]));
  const r = await runCalendarTool(db, gork(db), call("calendar_busy", { account: "bob@gmail.com", from: "2026-12-19", to: "2026-12-20" }), 1, () => {});
  expect(r.result).toContain("reconnect");
  expect(googleAccounts(db).find((a) => a.email === "bob@gmail.com")?.needs_reconnect).toBe(true);
});

test("a sign-in without calendar access is refused; a token missing the scope asks to reconnect", async () => {
  const db = await withAccounts();
  await expect(connect(db, "nocal")).rejects.toThrow("Calendar access wasn't allowed");
  expect(googleAccounts(db).map((a) => a.email)).not.toContain("nocal@gmail.com");
  const f = ghttp.fetch;
  ghttp.fetch = async (url: string, init?: RequestInit) =>
    url.includes("/calendar/") ? Response.json({ error: { message: "Request had insufficient authentication scopes." } }, { status: 403 }) : f(url, init);
  const r = await runCalendarTool(db, gork(db), call("calendar_events", { account: "ann@gmail.com", from: "2026-12-19", to: "2026-12-20" }), 1, () => {});
  expect(r.result).toContain("Reconnect");
  expect(googleAccounts(db).find((a) => a.email === "ann@gmail.com")?.needs_reconnect).toBe(true);
});

test("the calendar guide tells bots to use calendar tools first and not swap in reminders", async () => {
  const { calendarGuide } = await import("./google");
  const g = calendarGuide(await withAccounts());
  expect(g).toContain("use the calendar_* tools yourself first");
  expect(g).toContain("Don't quietly substitute a reminder");
});

test("free slots: busy times merged, working hours kept, short gaps skipped", () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const busy = [
    { start: at(21, 10), end: at(21, 11) },
    { start: at(21, 10, 30), end: at(21, 12) }, // overlaps the first
    { start: at(21, 12, 20), end: at(21, 13) }, // leaves a 20-minute gap: too short for 30
    { start: at(22, 8), end: at(22, 9, 30) }, // before working hours, partly
  ];
  const slots = freeSlots(busy, at(21, 0), at(23, 0), 30, [9 * 60, 18 * 60]).map((x) => [new Date(x.start).toTimeString().slice(0, 5), new Date(x.end).toTimeString().slice(0, 5), new Date(x.start).getDate()]);
  expect(slots).toEqual([["09:00", "10:00", 21], ["13:00", "18:00", 21], ["09:30", "18:00", 22]]);
  expect(freeSlots([{ start: at(21, 9), end: at(21, 18) }], at(21, 0), at(22, 0), 30)).toEqual([]);
});

test("calendar_free_slots asks Google for busy times and lists what's free", async () => {
  const db = await withAccounts();
  const inner = ghttp.fetch;
  ghttp.fetch = async (url: string, init?: RequestInit) =>
    new URL(url).pathname.endsWith("/freeBusy") ? Response.json({ calendars: { primary: { busy: [{ start: "2026-12-21T04:30:00Z", end: "2026-12-21T05:30:00Z" }] } } }) : inner(url, init);
  const r = await runCalendarTool(db, gork(db), call("calendar_free_slots", { account: "ann@gmail.com", duration_min: 45, from: "2026-12-21", to: "2026-12-22" }), 1, () => {});
  expect(r.result).toStartWith("Free for 45 min or more:");
  expect((await runCalendarTool(db, gork(db), call("calendar_free_slots", { duration_min: 45, from: "2026-12-21", to: "2026-12-22", working_hours: "9-5" }), 1, () => {})).result).toContain("working_hours must look like");
});

test("answering an invitation asks first (not in Auto mode) and tells the organizer", async () => {
  const db = await withAccounts();
  const inner = ghttp.fetch;
  let patched: any;
  ghttp.fetch = async (url: string, init: RequestInit = {}) => {
    if (url.includes("/events/inv1") && (init.method ?? "GET") === "GET")
      return Response.json({ id: "inv1", summary: "Design review", organizer: { email: "lead@x.com" }, start: { dateTime: "2026-12-22T10:00:00Z" }, end: { dateTime: "2026-12-22T11:00:00Z" }, attendees: [{ email: "lead@x.com" }, { email: "ann@gmail.com", self: true, responseStatus: "needsAction" }] });
    if (url.includes("/events/inv1") && init.method === "PATCH") return (patched = { url, body: JSON.parse(String(init.body)) }), Response.json({ id: "inv1" });
    return inner(url, init);
  };
  const pending = runCalendarTool(db, gork(db), call("calendar_respond", { account: "ann@gmail.com", event_id: "inv1", response: "declined" }), 1, () => {});
  while (!approvals.list().length) await Bun.sleep(5);
  expect(approvals.list()[0].command).toContain("Decline: Design review");
  approvals.answer(approvals.list()[0].id, true);
  expect((await pending).result).toBe("Answered “Design review”: declined.");
  expect(patched.url).toContain("sendUpdates=all");
  expect(patched.body.attendees.find((x: any) => x.self).responseStatus).toBe("declined");
  const auto = await runCalendarTool(db, gork(db, { auto_mode: true }), call("calendar_respond", { account: "ann@gmail.com", event_id: "inv1", response: "maybe" }), 1, () => {});
  expect(auto.result).toContain("response must be");
});

test("a repeating event carries its rule and a time zone", async () => {
  const db = await withAccounts();
  const r = await runCalendarTool(db, gork(db, { auto_mode: true }), call("calendar_create", { account: "ann@gmail.com", title: "Standup", start: "2026-12-21T09:30:00+05:30", end: "2026-12-21T09:45:00+05:30", repeat: "FREQ=WEEKLY;BYDAY=MO,WE,FR" }), 1, () => {});
  expect(r.result).toContain("Created");
  const sent = reqs.findLast((x) => x.method === "POST" && x.url.endsWith("/events"))!.body;
  expect(sent.recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR"]);
  expect(sent.start.timeZone).toBeTruthy();
  expect((await runCalendarTool(db, gork(db), call("calendar_create", { account: "ann@gmail.com", title: "x", start: "2026-12-21", end: "2026-12-22", repeat: "every tuesday" }), 1, () => {})).result).toContain("repeat must be an RRULE");
});
