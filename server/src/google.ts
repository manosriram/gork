import type { Bot, Db } from "./db";
import type { Tool, ToolCall } from "./types";
import { askApproval as ask, type ShellCard } from "./shell";
import { events } from "./tasks";
import { realDay } from "./everyday";
import { secrets } from "./secrets";

// ---- Google sign-in (OAuth for a desktop app, PKCE, loopback redirect to the server) and Calendar tools. Drive is in gdrive.ts. ----

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const CAL = "https://www.googleapis.com/calendar/v3";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const SCOPES = `openid email https://www.googleapis.com/auth/calendar ${DRIVE_SCOPE}`;

export type GoogleAccount = { email: string; needs_reconnect?: boolean; drive?: boolean }; // drive: allowed Google Drive at sign-in
type Client = { id: string; secret: string };

/** Keychain + HTTP; swapped for fakes in tests. */
export const gsecrets = {
  get: (name: string) => secrets.get(name),
  set: (name: string, value: string) => secrets.set(name, value),
  delete: (name: string) => secrets.delete(name),
};
export const ghttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }) };

export const googleAccounts = (db: Db): GoogleAccount[] => JSON.parse(db.getSetting("google_accounts") ?? "[]");
const saveAccounts = (db: Db, list: GoogleAccount[]) => db.setSetting("google_accounts", JSON.stringify(list));

export async function googleClient(): Promise<Client | null> {
  const v = await gsecrets.get("google-client");
  return v ? JSON.parse(v) : null;
}
export async function setGoogleClient(body: Record<string, unknown>): Promise<string | null> {
  const id = typeof body.client_id === "string" ? body.client_id.trim() : "";
  const secret = typeof body.client_secret === "string" ? body.client_secret.trim() : "";
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) return "client_id should end in .apps.googleusercontent.com";
  if (!secret) return "client_secret is required";
  try {
    await gsecrets.set("google-client", JSON.stringify({ id, secret }));
  } catch {
    return "No OS keychain on this machine to store the client";
  }
  return null;
}

// Sign-ins in progress: state → PKCE verifier. ponytail: in memory, a server restart mid-sign-in means clicking Connect again.
const flows = new Map<string, { verifier: string; redirect: string; at: number }>();
const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString("base64url");

/** The Google URL the app opens in the browser. Google sends the user back to the server's /api/google/callback. */
export async function startGoogleSignIn(redirect: string): Promise<string> {
  const client = await googleClient();
  if (!client) throw new Error("Add your Google client ID and secret first");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  for (const [k, f] of flows) if (Date.now() - f.at > 15 * 60_000) flows.delete(k);
  flows.set(state, { verifier, redirect, at: Date.now() });
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline", // a refresh token, so it keeps working
    prompt: "consent select_account",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return `${AUTH}?${q}`;
}

/** Finishes a sign-in from Google's redirect. Returns the account's email. */
export async function finishGoogleSignIn(db: Db, state: string, code: string): Promise<string> {
  const flow = flows.get(state);
  if (!flow) throw new Error("This sign-in link expired. Sign in with Google again.");
  flows.delete(state);
  const client = (await googleClient())!;
  const res = await ghttp.fetch(TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: flow.redirect, grant_type: "authorization_code", code_verifier: flow.verifier }),
  });
  const t = (await res.json()) as any;
  if (!res.ok) throw new Error(t.error_description ?? t.error ?? `Google said ${res.status}`);
  if (!String(t.scope ?? "").includes("auth/calendar"))
    throw new Error("Calendar access wasn't allowed. Sign in with Google again and tick the box that lets Gork see and edit your calendars.");
  if (!t.refresh_token) throw new Error("Google didn't return a refresh token. Remove Gork's access at myaccount.google.com/permissions and connect again.");
  const email = String(JSON.parse(Buffer.from(String(t.id_token).split(".")[1]!, "base64url").toString()).email ?? "").toLowerCase();
  if (!email) throw new Error("Google didn't say which account this is");
  await gsecrets.set(`google:${email}`, t.refresh_token);
  tokens.set(email, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 });
  saveAccounts(db, [...googleAccounts(db).filter((a) => a.email !== email), { email, drive: String(t.scope).split(" ").includes(DRIVE_SCOPE) }]);
  events.emit({ type: "google_changed" });
  return email;
}

export async function removeGoogleAccount(db: Db, email: string) {
  const list = googleAccounts(db);
  if (!list.some((a) => a.email === email)) return false;
  const refresh = await gsecrets.get(`google:${email}`);
  if (refresh) await ghttp.fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }).catch(() => {});
  await gsecrets.delete(`google:${email}`).catch(() => {});
  tokens.delete(email);
  saveAccounts(db, list.filter((a) => a.email !== email));
  return true;
}

// Access tokens last an hour; refreshed on demand with in-flight deduplication for parallel read tools.
const tokens = new Map<string, { token: string; until: number }>();
const refreshing = new Map<string, Promise<string>>();
export async function accessToken(db: Db, email: string): Promise<string> {
  const c = tokens.get(email);
  if (c && c.until > Date.now()) return c.token;
  const pending = refreshing.get(email);
  if (pending) return pending;
  const job = (async () => {
    const [client, refresh] = await Promise.all([googleClient(), gsecrets.get(`google:${email}`)]);
    if (!client || !refresh) throw new Error(`${email} isn't connected; connect it in Settings › Google on Gork's web page`);
    const res = await ghttp.fetch(TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, refresh_token: refresh, grant_type: "refresh_token" }),
    });
    const t = (await res.json()) as any;
    if (!res.ok) {
      if (t.error === "invalid_grant") {
        saveAccounts(db, googleAccounts(db).map((a) => (a.email === email ? { ...a, needs_reconnect: true } : a)));
        events.emit({ type: "google_changed" });
        throw new Error(`Google signed ${email} out; the user needs to reconnect it in Settings › Google on Gork's web page`);
      }
      throw new Error(t.error_description ?? t.error ?? `Google said ${res.status}`);
    }
    tokens.set(email, { token: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 });
    return t.access_token as string;
  })().finally(() => refreshing.delete(email));
  refreshing.set(email, job);
  return job;
}

/** Google said this account's sign-in doesn't cover Drive; Calendar keeps working. */
export function driveDenied(db: Db, email: string) {
  saveAccounts(db, googleAccounts(db).map((a) => (a.email === email ? { ...a, drive: false } : a)));
  events.emit({ type: "google_changed" });
}

async function gcal(db: Db, email: string, method: string, path: string, body?: object): Promise<any> {
  const res = await ghttp.fetch(CAL + path, {
    method,
    headers: { authorization: `Bearer ${await accessToken(db, email)}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const j = (await res.json().catch(() => ({}))) as any;
  if (res.status === 403 && /insufficient.*scope/i.test(j.error?.message ?? "")) {
    saveAccounts(db, googleAccounts(db).map((a) => (a.email === email ? { ...a, needs_reconnect: true } : a)));
    events.emit({ type: "google_changed" });
    throw new Error(`${email} didn't allow calendar access. The user needs to sign in again (Reconnect) in Settings › Google on Gork's web page and tick the calendar box.`);
  }
  if (!res.ok) throw new Error(j.error?.message ?? `Google Calendar said ${res.status}`);
  return j;
}

// ---- Calendar tools ----

export const hasCalendar = (bot: Bot) => !!bot.is_master || bot.skills.includes("calendar");
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function calendarGuide(db: Db) {
  const list = googleAccounts(db);
  if (!list.length) return "No calendar is connected yet. If the user asks about their calendar, tell them to connect Google in Settings › Google on Gork's web page.";
  return `Google Calendar accounts (pass the email as "account"): ${list.map((a) => a.email).join(", ")}.
"Calendar" (or "calender") always means the user's Google Calendar, never the macOS Calendar app or any other.
Whenever the user mentions their calendar, events, meetings, appointments or schedule, use the calendar_* tools yourself first: not reminders (schedule_task), not the shell, and don't hand it to another bot.
If a calendar tool fails, tell the user what failed and how to fix it. Don't quietly substitute a reminder; offer one instead and wait for their answer.
Times are in the user's time zone (${tz()}) unless you give an offset. Check for clashes before creating events.
Adding guests sends them invitations, so only invite people the user named.`;
}

export function calendarTools(db: Db): Tool[] {
  const accts = googleAccounts(db).map((a) => a.email);
  if (!accts.length) return [];
  const account = { type: "string", enum: accts, description: "Google account" };
  const when = (d: string) => ({ type: "string", description: `${d}, e.g. 2026-12-19T09:00 (local), or 2026-12-19 for all-day` });
  const event = {
    account,
    calendar: { type: "string", description: "Calendar id (default: primary)" },
    title: { type: "string" },
    start: when("Start"),
    end: when("End (for all-day: the day after the last day)"),
    location: { type: "string" },
    description: { type: "string" },
    guests: { type: "array", items: { type: "string" }, description: "Email addresses to invite" },
    repeat: { type: "string", description: 'For a repeating event: an RRULE, like "RRULE:FREQ=WEEKLY;BYDAY=MO" or "RRULE:FREQ=MONTHLY;COUNT=6"' },
  };
  const fn = (name: string, description: string, properties: object, required: string[]): Tool => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  return [
    fn("calendar_events", "List events in a time range across all calendars (or one account).", { account, from: when("From"), to: when("To"), query: { type: "string", description: "Only events matching these words" } }, ["from", "to"]),
    fn("calendar_busy", "Busy times in a range on the primary calendars.", { account, from: when("From"), to: when("To") }, ["from", "to"]),
    fn("calendar_free_slots", "Free slots of at least a given length between two times, across the primary calendars.", {
      account, duration_min: { type: "number", description: "How long the slot must be, in minutes" }, from: when("From"), to: when("To"),
      working_hours: { type: "string", description: 'Only within these hours each day, like "09:00-18:00" (the default)' },
    }, ["duration_min", "from", "to"]),
    fn("calendar_respond", "Accept, decline or say maybe to an invitation. The organizer is told.", { account, calendar: { type: "string", description: "Calendar id (default: primary)" }, event_id: { type: "string" }, response: { type: "string", enum: ["accepted", "declined", "tentative"] } }, ["account", "event_id", "response"]),
    fn("calendar_create", "Create an event.", event, ["account", "title", "start", "end"]),
    fn("calendar_update", "Change an event. Only the fields given change; guests replaces the guest list.", { ...event, event_id: { type: "string" } }, ["account", "event_id"]),
    fn("calendar_delete", "Delete an event.", { account, calendar: event.calendar, event_id: { type: "string" } }, ["account", "event_id"]),
  ];
}
export const CALENDAR_TOOL_NAMES = new Set(["calendar_events", "calendar_busy", "calendar_free_slots", "calendar_respond", "calendar_create", "calendar_update", "calendar_delete"]);

/** Free stretches of at least `minutes` between `from` and `to` (ms), inside working hours each day (local time),
 *  around the busy times. At most 20. */
export function freeSlots(busy: { start: number; end: number }[], from: number, to: number, minutes: number, hours: [number, number] = [9 * 60, 18 * 60]) {
  const merged: { start: number; end: number }[] = [];
  for (const b of [...busy].sort((x, y) => x.start - y.start)) {
    const last = merged.at(-1);
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else merged.push({ ...b });
  }
  const out: { start: number; end: number }[] = [];
  const day = new Date(from);
  day.setHours(0, 0, 0, 0);
  for (; day.getTime() < to && out.length < 20; day.setDate(day.getDate() + 1)) {
    const open = Math.max(from, new Date(day).setHours(0, hours[0], 0, 0));
    const close = Math.min(to, new Date(day).setHours(0, hours[1], 0, 0));
    let t = open;
    for (const b of merged) {
      if (b.end <= t || b.start >= close) continue;
      if (b.start - t >= minutes * 60_000) out.push({ start: t, end: b.start });
      t = Math.max(t, b.end);
    }
    if (close - t >= minutes * 60_000) out.push({ start: t, end: close });
  }
  return out.slice(0, 20);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;
/** "2026-12-19" → all-day; "2026-12-19T09:00" → local time; with an offset, as given. */
function gtime(v: unknown): object | null {
  if (typeof v !== "string" || !realDay(v)) return null;
  if (DAY.test(v)) return { date: v };
  if (!STAMP.test(v)) return null;
  return /(Z|[+-]\d{2}:?\d{2})$/.test(v) ? { dateTime: v } : { dateTime: v.length === 16 ? v + ":00" : v, timeZone: tz() };
}
/** RFC 3339 for list/busy ranges (local when no offset). */
function rfc(v: unknown): string | null {
  if (typeof v !== "string" || !realDay(v)) return null;
  if (DAY.test(v)) return new Date(v + "T00:00:00").toISOString();
  if (!STAMP.test(v)) return null;
  const d = new Date(v);
  return isNaN(+d) ? null : d.toISOString();
}
const fmt = (t: any) => (t?.date ? `${t.date} (all day)` : t?.dateTime ? new Date(t.dateTime).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "?");
const describe = (e: any, acct: string, cal?: string) =>
  `[${acct}${cal && cal !== "primary" ? ` / ${cal}` : ""} event ${e.id}] ${fmt(e.start)} → ${fmt(e.end)} · ${e.summary ?? "(no title)"}${e.location ? ` · ${e.location}` : ""}${e.attendees?.length ? ` · with ${e.attendees.map((a: any) => a.email).join(", ")}` : ""}`;

export async function runCalendarTool(db: Db, bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<{ result: string; card?: ShellCard }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const accts = googleAccounts(db).map((x) => x.email);
  const account = typeof a.account === "string" ? a.account.toLowerCase() : undefined;
  if (account && !accts.includes(account)) return { result: `Error: unknown account ${a.account}` };
  const cal = typeof a.calendar === "string" && a.calendar.trim() ? a.calendar.trim() : "primary";
  try {
    switch (call.name) {
      case "calendar_events":
      case "calendar_busy":
      case "calendar_free_slots": {
        const from = rfc(a.from), to = rfc(a.to);
        if (!from || !to) return { result: "Error: from and to must be dates like 2026-12-19 or 2026-12-19T09:00" };
        const targets = account ? [account] : accts;
        if (call.name === "calendar_free_slots") {
          const minutes = Math.round(Number(a.duration_min));
          if (!(minutes > 0 && minutes <= 24 * 60)) return { result: "Error: duration_min must be a number of minutes, like 30" };
          const hm = String(a.working_hours ?? "09:00-18:00").match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
          if (!hm) return { result: 'Error: working_hours must look like "09:00-18:00"' };
          const hours: [number, number] = [Number(hm[1]) * 60 + Number(hm[2]), Number(hm[3]) * 60 + Number(hm[4])];
          if (hours[0] >= hours[1]) return { result: "Error: working_hours must start before they end" };
          const busy = (await Promise.all(targets.map(async (acct) => {
            const r = await gcal(db, acct, "POST", "/freeBusy", { timeMin: from, timeMax: to, timeZone: tz(), items: [{ id: "primary" }] });
            return (r.calendars?.primary?.busy ?? []).map((b: any) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }));
          }))).flat();
          const slots = freeSlots(busy, Date.parse(from), Date.parse(to), minutes, hours);
          const at = (ms: number) => fmt({ dateTime: new Date(ms).toISOString() });
          return { result: slots.length ? `Free for ${minutes} min or more:\n${slots.map((x) => `${at(x.start)} → ${new Date(x.end).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })} (${Math.round((x.end - x.start) / 60_000)} min)`).join("\n")}` : `No free ${minutes}-minute slot in that range${a.working_hours ? " within those hours" : " between 09:00 and 18:00"}.` };
        }
        if (call.name === "calendar_busy") {
          const out = await Promise.all(targets.map(async (acct) => {
            const r = await gcal(db, acct, "POST", "/freeBusy", { timeMin: from, timeMax: to, timeZone: tz(), items: [{ id: "primary" }] });
            const busy = r.calendars?.primary?.busy ?? [];
            return busy.map((b: any) => `${acct}: busy ${fmt({ dateTime: b.start })} → ${fmt({ dateTime: b.end })}`);
          }));
          const lines = out.flat();
          return { result: lines.length ? lines.join("\n") : "Free the whole time." };
        }
        const lines: { at: string; line: string }[] = [];
        for (const acct of targets) {
          const cals = ((await gcal(db, acct, "GET", "/users/me/calendarList?minAccessRole=reader")).items ?? []).filter((c: any) => c.selected !== false || c.primary);
          for (const c of cals) {
            const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "100" });
            if (a.query) q.set("q", String(a.query));
            const r = await gcal(db, acct, "GET", `/calendars/${encodeURIComponent(c.id)}/events?${q}`);
            for (const e of r.items ?? []) if (e.status !== "cancelled") lines.push({ at: e.start?.dateTime ?? e.start?.date ?? "", line: describe(e, acct, c.primary ? "primary" : c.summary) });
          }
        }
        const ms = (at: string) => new Date(DAY.test(at) ? `${at}T00:00` : at).getTime(); // an all-day event starts at local midnight, not UTC's
        lines.sort((x, y) => ms(x.at) - ms(y.at));
        return { result: lines.length ? lines.map((l) => l.line).join("\n") : "No events in that range." };
      }
      case "calendar_create":
      case "calendar_update": {
        if (!account) return { result: "Error: account is required" };
        const create = call.name === "calendar_create";
        const body: Record<string, any> = {};
        if (a.title !== undefined) body.summary = String(a.title);
        if (a.location !== undefined) body.location = String(a.location);
        if (a.description !== undefined) body.description = String(a.description);
        for (const k of ["start", "end"] as const)
          if (a[k] !== undefined) {
            const t = gtime(a[k]);
            if (!t) return { result: `Error: ${k} must look like 2026-12-19T09:00 or 2026-12-19` };
            body[k] = t;
          }
        if (create && (!body.summary || !body.start || !body.end)) return { result: "Error: title, start and end are required" };
        const guests = Array.isArray(a.guests) ? a.guests.map(String).map((s: string) => s.trim()).filter(Boolean) : undefined;
        if (guests?.some((g: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g))) return { result: "Error: guests must be email addresses" };
        if (guests) body.attendees = guests.map((email: string) => ({ email }));
        if (a.repeat !== undefined && a.repeat !== "") {
          const rule = String(a.repeat).trim().replace(/^(?!RRULE:)/i, "RRULE:");
          if (!/^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[\w,:+-]+)*$/i.test(rule)) return { result: 'Error: repeat must be an RRULE like "RRULE:FREQ=WEEKLY;BYDAY=MO"' };
          body.recurrence = [rule.toUpperCase()];
          // Google needs a time zone on the start and end of a repeating event.
          for (const k of ["start", "end"] as const) if (body[k]?.dateTime && !body[k].timeZone) body[k].timeZone = tz();
        }
        if (!create && !a.event_id) return { result: "Error: event_id is required" };
        const summary = [
          `${create ? "New event" : "Change event"}${body.summary ? `: ${body.summary}` : ""}`,
          body.start ? `When: ${fmt(body.start.date ? body.start : { dateTime: a.start })}${body.end ? ` → ${fmt(body.end.date ? body.end : { dateTime: a.end })}` : ""}` : "",
          body.location ? `Where: ${body.location}` : "",
          body.recurrence ? `Repeats: ${body.recurrence[0].slice(6)}` : "",
          guests?.length ? `Invites: ${guests.join(", ")}` : "",
          `Calendar: ${account}`,
        ].filter(Boolean).join("\n");
        const c: ShellCard = { id: call.id, kind: "calendar", command: summary, reason: create ? `Add “${body.summary}” to your calendar` : "Change a calendar event", status: "running" };
        // Invitations email other people: ask first unless Auto mode is on.
        if (guests?.length && !bot.auto_mode) {
          if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve, so nothing changed. Don't retry; offer to create it without guests.", card: { ...c, status: "denied" } };
        } else card(c);
        const send = guests?.length ? "?sendUpdates=all" : "";
        const e = create
          ? await gcal(db, account, "POST", `/calendars/${encodeURIComponent(cal)}/events${send}`, body)
          : await gcal(db, account, "PATCH", `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(a.event_id)}${send}`, body);
        const done: ShellCard = { ...c, status: "done", output: create ? "Added" : "Changed" };
        card(done);
        return { result: `${create ? "Created" : "Updated"}: ${describe(e, account, cal)}`, card: done };
      }
      case "calendar_respond": {
        if (!account || !a.event_id) return { result: "Error: account and event_id are required" };
        if (!["accepted", "declined", "tentative"].includes(a.response)) return { result: "Error: response must be accepted, declined or tentative" };
        const path = `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(a.event_id)}`;
        const e = await gcal(db, account, "GET", path);
        const attendees: any[] = e.attendees ?? [];
        const me = attendees.find((x) => x.self) ?? attendees.find((x) => String(x.email).toLowerCase() === account);
        if (!me) return { result: "Error: you're not a guest of that event, so there's nothing to answer" };
        const word = ({ accepted: "Accept", declined: "Decline", tentative: "Maybe" } as Record<string, string>)[a.response];
        const c: ShellCard = { id: call.id, kind: "calendar", command: `${word}: ${e.summary ?? "(no title)"}\nWhen: ${fmt(e.start)} → ${fmt(e.end)}${e.organizer?.email ? `\nOrganizer: ${e.organizer.email}` : ""}\nCalendar: ${account}`, reason: `Answer an invitation (${word.toLowerCase()})`, status: "running" };
        // The organizer gets an email: ask first unless Auto mode is on.
        if (!bot.auto_mode) {
          if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve, so the invitation wasn't answered.", card: { ...c, status: "denied" } };
        } else card(c);
        me.responseStatus = a.response;
        await gcal(db, account, "PATCH", `${path}?sendUpdates=all`, { attendees });
        const done: ShellCard = { ...c, status: "done", output: ({ accepted: "Accepted", declined: "Declined", tentative: "Said maybe" } as Record<string, string>)[a.response] };
        card(done);
        return { result: `Answered “${e.summary ?? "(no title)"}”: ${a.response}.`, card: done };
      }
      case "calendar_delete": {
        if (!account || !a.event_id) return { result: "Error: account and event_id are required" };
        const e = await gcal(db, account, "GET", `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(a.event_id)}`);
        const c: ShellCard = { id: call.id, kind: "calendar", command: `${e.summary ?? "(no title)"}\nWhen: ${fmt(e.start)} → ${fmt(e.end)}\nCalendar: ${account}`, reason: "Delete a calendar event", status: "running" };
        if (!bot.auto_mode) {
          if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve, so the event wasn't deleted.", card: { ...c, status: "denied" } };
        } else card(c);
        await gcal(db, account, "DELETE", `/calendars/${encodeURIComponent(cal)}/events/${encodeURIComponent(a.event_id)}`);
        const done: ShellCard = { ...c, status: "done", output: "Deleted" };
        card(done);
        return { result: "Deleted.", card: done };
      }
    }
    return { result: `Error: unknown tool ${call.name}` };
  } catch (e) {
    return { result: `Error: ${(e as Error).message}` };
  }
}
