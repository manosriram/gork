import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { Bot } from "./db";
import type { Tool, ToolCall } from "./types";
import { askApproval, type ShellCard } from "./shell";
import { events } from "./tasks";
import { realDay } from "./everyday";

// ---- The Android phone as a tool: the app keeps /api/events?client=phone open, the server sends it a `phone_request`
// there, and the app answers with POST /api/phone/:id. Reads SMS, notifications, contacts and the phone's own
// calendars (Samsung too), sends texts, and waits for OTPs. ----

let phones = 0; // open phone streams
const waiting = new Map<string, (r: { result?: unknown; error?: string }) => void>();

export const phone = {
  connected: () => phones > 0,
  /** Counts a phone stream as connected; call the returned function once when it closes. */
  attach() {
    phones++;
    let done = false;
    return () => void (done || ((done = true), phones--));
  },
  /** The app's answer to a request. False if nothing is waiting for it (timed out or answered). */
  answer(id: string, body: { result?: unknown; error?: string }) {
    const w = waiting.get(id);
    if (!w) return false;
    w(body);
    return true;
  },
};

/** Sends one request to the phone and waits for its answer. */
export function askPhone(op: string, args: Record<string, unknown>, timeoutMs = 20_000): Promise<any> {
  if (!phones) return Promise.reject(new Error("The phone isn't connected. Open Gork on the Android phone (Tailscale on) and try again."));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (waiting.delete(id), reject(new Error("The phone didn't answer in time."))), timeoutMs);
    waiting.set(id, (r) => {
      clearTimeout(timer);
      waiting.delete(id);
      r.error ? reject(new Error(r.error)) : resolve(r.result);
    });
    events.emit({ type: "phone_request", id, op, args });
  });
}

export const hasPhone = (bot: Bot) => !!bot.is_master || bot.skills.includes("phone");

export const PHONE_GUIDE = `You can use the user's Android phone: read text messages (phone_messages), recent notifications from any app such as WhatsApp or bank alerts (phone_notifications), contacts (phone_contacts) and the phone's calendars, including Samsung-only ones (phone_calendar), and send a text (phone_send_sms, the user approves first).
When a website sends a one-time code to the phone, call phone_otp right after triggering it and type the code in; don't ask the user for it.
Photos and files on the phone: find them with phone_files (by name, folder like Camera, Screenshots, Download or WhatsApp, type and date; use contains to search inside PDFs when the name won't say, e.g. a scan), then phone_file_get copies one over, gives you a link, and its text for PDFs. Put that link in your reply as a markdown link so the user can open it.
Places: "remind me to buy milk when I'm near DMart" or "…when I leave Home" is phone_location_reminder (on: arrive or leave) (the phone notifies on arrival, even with Gork away). It takes a saved place (phone_places: "save this as Store" saves where the phone is now), a place name or address, or "lat,lng". When it returns several candidates, ask the user which with ask_user, then call again with that candidate's lat,lng and label. A time-based reminder is schedule_task, not this.`;
/** One line about pictures, by whether the model takes them. */
export const pictureGuide = (vision: boolean) =>
  vision
    ? "You can see pictures: photos the user attaches, photos phone_file_get copies, and photos found with look set to true come to you as images."
    : "You can't see inside pictures; pick photos by name, folder and date.";

const fn = (name: string, description: string, properties: Record<string, object>, required: string[] = []): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

const otpTool = fn("phone_otp", "Wait for a one-time code (OTP) to arrive on the user's phone by SMS or notification, and return it. Call it right after asking a site to send the code.", {
  from: { type: "string", description: "Optional: who sends it, e.g. the bank or site name, to pick the right code" },
  wait_seconds: { type: "number", description: "How long to wait (default 90, max 180)" },
});

export function phoneTools(phone: boolean, browser: boolean): Tool[] {
  if (!phone) return browser ? [otpTool] : [];
  return [
    fn("phone_messages", "Search text messages (SMS) on the user's phone, newest first.", {
      query: { type: "string", description: "Text to look for in the message (optional)" },
      from: { type: "string", description: "Sender name or number (optional)" },
      days: { type: "number", description: "How far back, in days (default 7)" },
      limit: { type: "number", description: "Most messages to return (default 30)" },
    }),
    fn("phone_notifications", "Recent notifications on the user's phone (WhatsApp, bank alerts, deliveries…), newest first.", {
      app: { type: "string", description: "App name to filter by, e.g. WhatsApp (optional)" },
      minutes: { type: "number", description: "How far back, in minutes (default 240)" },
    }),
    fn("phone_contacts", "Look up contacts on the user's phone by name, number or email.", { query: { type: "string" } }, ["query"]),
    fn("phone_calendar", "Events from every calendar on the phone (Google, Samsung, Outlook…) between two dates.", {
      from: { type: "string", description: "Start, YYYY-MM-DD (default today)" },
      to: { type: "string", description: "End, YYYY-MM-DD inclusive (default from + 7 days)" },
    }),
    fn("phone_send_sms", "Send a text message (SMS) from the user's phone. The user approves first.", {
      to: { type: "string", description: "Phone number, or a contact's exact name" },
      text: { type: "string" },
    }, ["to", "text"]),
    fn("phone_files", "Find photos, videos, PDFs and other files on the user's phone, newest first.", {
      query: { type: "string", description: "Part of the file or folder name, e.g. passport, invoice, Screenshots (optional)" },
      contains: { type: "string", description: "Words to look for inside the file: searches the text of PDFs and text files, best matches first, e.g. \"shakespeare sonnet\" (optional; slower)" },
      kind: { type: "string", enum: ["any", "photo", "video", "pdf", "document"], description: "Default any" },
      days: { type: "number", description: "Only files from the last N days (optional)" },
      limit: { type: "number", description: "Most files to return (default 30)" },
    }),
    fn("phone_file_get", "Copy one file from the phone to Gork and get a link to it (and its text, for small text files).", {
      id: { type: "string", description: "The file's id from phone_files" },
    }, ["id"]),
    fn("phone_places", "The user's saved places (Home, Office, Store…): list them, save where the phone is right now under a name, or forget one.", {
      action: { type: "string", enum: ["list", "save", "forget"] },
      name: { type: "string", description: "For save and forget" },
    }, ["action"]),
    fn("phone_location_reminder", "Remind the user when they arrive at or leave a place: the phone watches for it and notifies once. Also lists or cancels these reminders.", {
      action: { type: "string", enum: ["add", "list", "cancel"] },
      text: { type: "string", description: "For add: what to remind, e.g. \"Buy milk\"" },
      place: { type: "string", description: "For add: a saved place's name, a place name or address (e.g. \"DMart Indiranagar\"), or \"lat,lng\"" },
      label: { type: "string", description: "For add with lat,lng: the place's name to show" },
      on: { type: "string", enum: ["arrive", "leave"], description: "For add: when they get there (default) or when they leave" },
      radius_m: { type: "number", description: "How near counts, in meters (default 200, 100–2000)" },
      id: { type: "string", description: "For cancel" },
    }, ["action"]),
    otpTool,
  ];
}

// Files copied from the phone live here and are served at /api/files/<name>.
export const filesDir = () => join(process.env.GORK_DATA ?? join(homedir(), ".gork"), "files");
const MAX_FILE = 20 * 1024 * 1024;

/** A file attached to a chat message: shown as a chip, linked for the model. */
export type FileRef = { name: string; url: string; size: number };

/** Saves a file the user attached in the app. `text` is what the app read out of it (PDFs); text files are read here. */
export function saveUpload(filename: string, bytes: Uint8Array, mime: string, text?: string): FileRef | string {
  if (!bytes.length) return "That file is empty";
  if (bytes.length > MAX_FILE) return "Files can be up to 20 MB";
  const clean = basename(filename).replace(/[^\w.\- ]/g, "_") || "file";
  let name = `${Date.now()}-${clean}`;
  for (let n = 2; existsSync(join(filesDir(), name)); n++) name = `${Date.now()}${n}-${clean}`; // two files with one name in the same millisecond
  mkdirSync(filesDir(), { recursive: true });
  writeFileSync(join(filesDir(), name), bytes);
  const body = text?.trim() ? text : /^text\/|json|csv|xml|yaml|markdown/.test(mime) || /\.(txt|md|csv|json|log|ya?ml|xml|ini|conf)$/i.test(clean) ? Buffer.from(bytes).toString("utf8") : "";
  if (body.trim()) writeFileSync(join(filesDir(), name + ".gork.txt"), body.slice(0, 200_000));
  return { name: clean, url: `/api/files/${encodeURIComponent(name)}`, size: bytes.length };
}

/** The stored file an /api/files link points at, or null. basename keeps it inside the folder. */
export function fileAt(url: string): { path: string; size: number } | null {
  const name = basename(decodeURIComponent(url.replace(/^.*\/api\/files\//, "")));
  const path = join(filesDir(), name);
  return name && existsSync(path) ? { path, size: statSync(path).size } : null;
}

/** What the model reads for an attached file: its name, its link, and its text when there is some. */
export function fileForModel(f: FileRef): string {
  const at = fileAt(f.url);
  const textPath = at && at.path + ".gork.txt";
  const body = textPath && existsSync(textPath) ? readFileSync(textPath, "utf8") : "";
  const head = `[Attached file: ${f.name} (${size(f.size)}). Link: ${f.url}]`;
  if (body) return `${head}\n${body.slice(0, 12_000)}${body.length > 12_000 ? "\n… (cut off)" : ""}`;
  return `${head}\n(${/\.(png|jpe?g|gif|webp|heic)$/i.test(f.name) ? "A picture: you can't see inside it" : "No text could be read from it"}. You can still email it or share the link.)`;
}

export const isPicture = (name: string) => /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?)$/i.test(name);
const PICTURE_EDGE = 1568; // the long edge models see best at; bigger only costs more
const HAS_VIPS = !!Bun.which("vips");
const HAS_SIPS = !!Bun.which("sips");
const pictureCache = new Map<string, { mtimeMs: number; url: string }>();
const MAX_PIC_CACHE = 24;

function cachePicture(key: string, mtimeMs: number, url: string): string {
  if (pictureCache.has(key)) pictureCache.delete(key);
  else if (pictureCache.size >= MAX_PIC_CACHE) {
    const oldest = pictureCache.keys().next().value;
    if (oldest !== undefined) pictureCache.delete(oldest);
  }
  pictureCache.set(key, { mtimeMs, url });
  return url;
}

/** A picture for a model that takes images: a JPEG at most 1568 px on its long edge, as a data: URL. Kept next to the
 *  file (.gork.jpg), so a chat sends the same bytes every turn. Null when it can't be read. */
export async function pictureForModel(path: string): Promise<string | null> {
  const small = path + ".gork.jpg";
  if (!existsSync(small)) {
    const tries = [
      ...(HAS_VIPS ? [["vips", "thumbnail", path, `${small}[Q=80]`, String(PICTURE_EDGE), "--size", "down"]] : []),
      ...(HAS_SIPS ? [["sips", "-Z", String(PICTURE_EDGE), "-s", "format", "jpeg", path, "--out", small]] : []),
    ];
    for (const argv of tries) {
      const p = Bun.spawn(argv, { stdout: "ignore", stderr: "ignore", timeout: 30_000 });
      if ((await p.exited) === 0 && existsSync(small)) break;
    }
    // Neither tool: a small JPEG or PNG can go as it is.
    if (!existsSync(small)) {
      if (!/\.(jpe?g|png)$/i.test(path)) return null;
      const st = statSync(path);
      if (st.size > 4 * 1024 * 1024) return null;
      const hit = pictureCache.get(path);
      if (hit && hit.mtimeMs === st.mtimeMs) return hit.url;
      const bytes = await Bun.file(path).arrayBuffer();
      return cachePicture(path, st.mtimeMs, `data:image/${/png$/i.test(path) ? "png" : "jpeg"};base64,${Buffer.from(bytes).toString("base64")}`);
    }
  }
  const st = statSync(small);
  const hit = pictureCache.get(small);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.url;
  const bytes = await Bun.file(small).arrayBuffer();
  return cachePicture(small, st.mtimeMs, `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`);
}

const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// Part of the Tools skill, not Phone: it only reads texts to add them up.
export const spendingTool = fn("phone_spending", "Money spent and received, added up exactly from the bank, card and UPI texts on the phone: totals, by payee, and the biggest payments.", {
  days: { type: "number", description: "How far back, in days (default 30, max 365)" },
});

export const PHONE_TOOL_NAMES = new Set(["phone_messages", "phone_notifications", "phone_contacts", "phone_calendar", "phone_send_sms", "phone_otp", "phone_files", "phone_file_get", "phone_spending", "phone_places", "phone_location_reminder"]);

// ---- Spending, from bank / card / UPI texts ----

export type Txn = { amount: number; kind: "debit" | "credit"; payee: string; reference?: string };
const NOT_A_PAYMENT = /\b(otp|one[- ]time|will be (debited|charged)|is due|due (on|by|date)|requested|request(ed)? money|collect request|mandate|pre-?approved|offer|reward points|minimum amount|bill generated|statement)\b/i;
const DEBIT = /\b(debited|spent|paid|sent|withdrawn|purchase|charged|txn of|transaction of|payment of)\b/i;
const CREDIT = /\b(credited|received|refund(ed)?|deposited|reversed)\b/i;
// "UPI Ref 1234", "Ref No. 1234", "transaction ID: 1234", "UTR 1234", "UPI/P2M/1234/": always has a digit, so "Refund" and "Ref your card" don't count.
const REFERENCE = /\b(?:(?:ref(?:erence)?|(?:txn|transaction)\s+(?:id|ref)|utr|rrn)\b\.?(?:\s*(?:id|no|number)\b\.?)?\s*(?:is\s+)?[:#=-]?\s*|upi\/(?:p2[am]|dr|cr)\/)(?=[a-z]*\d)([a-z0-9]+)/i;

/** One bank text read as a payment, or null. Heuristic: the first amount, and debit or credit by whichever word comes first. */
export function parseTxn(body: string): Txn | null {
  if (NOT_A_PAYMENT.test(body)) return null;
  const amt = /(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i.exec(body);
  if (!amt) return null;
  const d = body.search(DEBIT), c = body.search(CREDIT);
  if (d < 0 && c < 0) return null;
  const kind = c < 0 || (d >= 0 && d < c) ? "debit" : "credit";
  const amount = Number(amt[1].replace(/,/g, ""));
  if (!(amount > 0)) return null;
  let payee = "";
  const word = kind === "debit" ? /\b(?:at|to|towards|for|info:?)\s+(?:vpa\s+)?([A-Za-z0-9@._&'*\- ]{2,40}?)(?=\s+(?:on|ref|via|using|from|avl|avail|upi|is|was|has)\b|[.,;(]|\s*$)/gi : /\b(?:from|by)\s+(?:vpa\s+)?([A-Za-z0-9@._&'*\- ]{2,40}?)(?=\s+(?:on|ref|via|using|to|avl|avail|upi|is|was|has)\b|[.,;(]|\s*$)/gi;
  for (const m of body.matchAll(word)) {
    const p = m[1].trim().replace(/^(neft|imps|rtgs|upi|transfer)\s+(from\s+)?/i, "");
    if (p && !/^((your|a\/?c|ac|account|card|the|rs|inr)\b|xx|\*)/i.test(p) && !/^\d+$/.test(p)) {
      payee = p;
      break;
    }
  }
  const reference = REFERENCE.exec(body)?.[1].toUpperCase();
  return { amount, kind, payee: payee || "(unknown)", ...(reference ? { reference } : {}) };
}

export function spendingReport(msgs: { from: string; body: string; at: number; sent: boolean }[], days: number): string {
  // The bank and the UPI app often both text about one payment: the same amount within 3 minutes counts once,
  // unless both texts carry a reference and the references differ.
  const txns: (Txn & { at: number })[] = [];
  for (const m of msgs.filter((x) => !x.sent).sort((a, b) => a.at - b.at)) {
    const t = parseTxn(m.body);
    if (!t) continue;
    const near = txns.filter((x) => x.kind === t.kind && x.amount === t.amount && Math.abs(x.at - m.at) < 3 * 60_000);
    const same = near.find((x) => t.reference && x.reference === t.reference) ?? near.find((x) => !x.reference || !t.reference);
    if (!same) txns.push({ ...t, at: m.at });
    else same.reference ??= t.reference;
  }
  if (!txns.length) return `No bank, card or UPI payments found in texts from the last ${days} days.`;
  const r2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const out = txns.filter((t) => t.kind === "debit"), inn = txns.filter((t) => t.kind === "credit");
  const sum = (l: Txn[]) => l.reduce((s, t) => s + t.amount, 0);
  const by = new Map<string, { n: number; total: number }>();
  for (const t of out) {
    const k = t.payee.toLowerCase();
    const e = by.get(k) ?? { n: 0, total: 0 };
    (e.n++, (e.total += t.amount)), by.set(k, e);
  }
  const names = new Map(out.map((t) => [t.payee.toLowerCase(), t.payee]));
  return [
    `Last ${days} days, from ${txns.length} payment texts (read heuristically: a payment the bank never texted about is missing).`,
    `Spent: ₹${r2(sum(out))} in ${out.length} payments. Received: ₹${r2(sum(inn))} in ${inn.length}.`,
    "By payee:",
    ...[...by].sort((a, b) => b[1].total - a[1].total).slice(0, 20).map(([k, e]) => `- ${names.get(k)}: ₹${r2(e.total)} (${e.n})`),
    "Biggest payments:",
    ...[...out].sort((a, b) => b.amount - a.amount).slice(0, 10).map((t) => `- ${time(t.at)}: ₹${r2(t.amount)} to ${t.payee}`),
  ].join("\n");
}

const time = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const DAY = 86_400_000;

/** Runs one phone tool call; sending a text goes through the approval card. */
export async function runPhoneTool(bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<{ result: string; card?: ShellCard }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  try {
    switch (call.name) {
      case "phone_messages": {
        const since = Date.now() - Math.min(365, Math.max(1, Number(a.days) || 7)) * DAY;
        const list: { from: string; body: string; at: number; sent: boolean }[] = await askPhone("messages", { query: a.query ?? "", from: a.from ?? "", since, limit: Math.min(100, Number(a.limit) || 30) });
        return { result: list.length ? list.map((m) => `[${time(m.at)}] ${m.sent ? `to ${m.from}` : m.from}: ${m.body}`).join("\n") : "No matching messages." };
      }
      case "phone_notifications": {
        const since = Date.now() - Math.min(7 * 24 * 60, Math.max(1, Number(a.minutes) || 240)) * 60_000;
        const list: { app: string; title: string; text: string; at: number }[] = await askPhone("notifications", { app: a.app ?? "", since });
        return { result: list.length ? list.map((n) => `[${time(n.at)}] ${n.app}: ${n.title} — ${n.text}`).join("\n") : "No notifications in that time (or Gork can't see notifications yet: the user turns it on in the app's Settings)." };
      }
      case "phone_contacts": {
        if (!String(a.query ?? "").trim()) return { result: "Error: query is required" };
        const list: { name: string; phones: string[]; emails: string[] }[] = await askPhone("contacts", { query: String(a.query) });
        return { result: list.length ? list.map((c) => `${c.name}: ${[...c.phones, ...c.emails].join(", ")}`).join("\n") : "No matching contacts." };
      }
      case "phone_calendar": {
        for (const d of [a.from, a.to]) if (d && !(/^\d{4}-\d{2}-\d{2}$/.test(d) && realDay(d))) return { result: `Error: "${d}" isn't a date like 2026-12-19` };
        const from = a.from ? new Date(`${a.from}T00:00`).getTime() : new Date().setHours(0, 0, 0, 0);
        const to = a.to ? new Date(`${a.to}T00:00`).getTime() + DAY : from + 7 * DAY;
        const list: { title: string; start: number; end: number; allDay: boolean; calendar: string; location: string }[] = await askPhone("calendar", { from, to });
        return { result: list.length ? list.map((e) => `${e.allDay ? new Date(e.start).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" }) + " (all day)" : `${time(e.start)} – ${time(e.end)}`}: ${e.title}${e.location ? ` @ ${e.location}` : ""} [${e.calendar}]`).join("\n") : "No events in that range." };
      }
      case "phone_send_sms": {
        const to = String(a.to ?? "").trim(), text = String(a.text ?? "").trim();
        if (!to || !text) return { result: "Error: to and text are required" };
        const c: ShellCard = { id: call.id, command: `Text ${to}: “${text}”`, reason: "Send a text from your phone", kind: "phone", status: "running" };
        // ponytail: every text asks, even in Auto mode; relax for known contacts if it gets in the way.
        if (!(await askApproval(bot, c, conversationId, card))) return { result: "The user did not approve, so the text wasn't sent.", card: { ...c, status: "denied" } };
        const sentTo: string = await askPhone("send_sms", { to, text });
        card({ ...c, status: "done" });
        return { result: `Sent to ${sentTo}.`, card: { ...c, status: "done" } };
      }
      case "phone_spending": {
        const days = Math.min(365, Math.max(1, Math.round(Number(a.days) || 30)));
        const list: { from: string; body: string; at: number; sent: boolean }[] = await askPhone("messages", { query: "", from: "", since: Date.now() - days * DAY, limit: 5000 }, 60_000);
        return { result: spendingReport(list, days) };
      }
      case "phone_files": {
        const days = Number(a.days) > 0 ? Number(a.days) : 0;
        const contains = String(a.contains ?? "").trim();
        const list: { id: string; name: string; folder: string; mime: string; size: number; at: number; snippet?: string }[] = await askPhone("files", {
          query: String(a.query ?? ""), kind: ["photo", "video", "pdf", "document"].includes(a.kind) ? a.kind : "any",
          since: days ? Date.now() - days * DAY : 0, limit: Math.min(100, Number(a.limit) || 30), contains,
        }, contains ? 120_000 : 20_000); // reading inside PDFs takes a while
        return { result: list.length ? list.map((f) => `id ${f.id}: ${f.folder}${f.name} (${f.mime || "file"}, ${size(f.size)}, ${time(f.at)})${f.snippet ? `\n  “…${f.snippet}…”` : ""}`).join("\n") : "No matching files." };
      }
      case "phone_file_get": {
        const f: { name: string; mime: string; size: number; data: string; text?: string | null } = await askPhone("file_get", { id: String(a.id ?? ""), max: MAX_FILE }, 120_000);
        const bytes = Buffer.from(f.data, "base64");
        // The id keeps two files with the same name apart; basename keeps it inside the folder.
        const name = `${String(a.id).replace(/\D/g, "")}-${basename(f.name).replace(/[^\w.\- ]/g, "_")}`;
        mkdirSync(filesDir(), { recursive: true });
        writeFileSync(join(filesDir(), name), bytes);
        const link = `[${basename(f.name)}](/api/files/${encodeURIComponent(name)})`;
        const body = f.text ?? (/^text\/|json|csv|xml/.test(f.mime) && bytes.length <= 200_000 ? bytes.toString("utf8") : "");
        const text = body.trim() ? `\n\nContents:\n${body.slice(0, 12_000)}${body.length > 12_000 ? "\n… (cut off)" : ""}` : f.mime === "application/pdf" ? "\n\n(No text in this PDF: probably a scanned image.)" : "";
        return { result: `Copied ${f.name} (${size(bytes.length)}). Link for the user: ${link}${text}` };
      }
      case "phone_places": {
        const name = String(a.name ?? "").trim();
        if (a.action === "save" || a.action === "forget") {
          if (!name) return { result: "Error: name is required" };
          if (a.action === "forget") return (await askPhone("place_forget", { name }), { result: `Forgot ${name}.` });
          const p: { lat: number; lng: number; accuracy_m: number } = await askPhone("place_save", { name }, 45_000);
          return { result: `Saved ${name} at ${p.lat.toFixed(5)},${p.lng.toFixed(5)} (within ${p.accuracy_m} m).` };
        }
        const all: Record<string, { lat: number; lng: number }> = await askPhone("places", {});
        const names = Object.keys(all);
        return { result: names.length ? names.map((n) => `${n}: ${all[n].lat.toFixed(5)},${all[n].lng.toFixed(5)}`).join("\n") : "No saved places yet." };
      }
      case "phone_location_reminder": {
        if (a.action === "cancel") return (await askPhone("geo_cancel", { id: String(a.id ?? "") }), { result: "Cancelled." });
        if (a.action === "add") {
          const text = String(a.text ?? "").trim(), place = String(a.place ?? "").trim();
          if (!text || !place) return { result: "Error: text and place are required" };
          const r: { candidates?: { label: string; lat: number; lng: number; km_away?: number }[]; id?: string; place?: string; radius?: number } =
            await askPhone("geo_add", { text, place, label: String(a.label ?? ""), radius: Math.round(Number(a.radius_m) || 200), on: a.on === "leave" ? "leave" : "arrive" }, 60_000);
          if (r.candidates) return { result: r.candidates.length
            ? `Several places match, nothing set yet. Ask the user which:\n${r.candidates.map((c) => `- ${c.label} (${c.lat},${c.lng})${c.km_away != null ? `, ${c.km_away} km away` : ""}`).join("\n")}`
            : `No place called "${place}" found. Ask for a fuller name or address, or have them save it while there (phone_places save).` };
          return { result: a.on === "leave" ? `Set (id ${r.id}): "${text}" when leaving ${r.place} (${r.radius} m around it).` : `Set (id ${r.id}): "${text}" when within ${r.radius} m of ${r.place}.` };
        }
        const list: { id: string; text: string; place: string; radius: number; on?: string }[] = await askPhone("geo_list", {});
        return { result: list.length ? list.map((r) => `id ${r.id}: "${r.text}" ${r.on === "leave" ? "on leaving" : "near"} ${r.place} (${r.radius} m)`).join("\n") : "No location reminders." };
      }
      case "phone_otp": {
        const wait = Math.min(180, Math.max(5, Number(a.wait_seconds) || 90)) * 1000;
        const since = Date.now() - 3 * 60_000; // the code may have landed just before the call
        const end = Date.now() + wait;
        while (Date.now() < end) {
          const codes: { code: string; from: string; at: number }[] = await askPhone("otp", { since, from: a.from ?? "" });
          if (codes.length) return { result: `Code ${codes[0].code} (from ${codes[0].from}, ${time(codes[0].at)})` };
          await Bun.sleep(3000);
        }
        return { result: "Error: no code arrived on the phone in time" };
      }
    }
    return { result: `Error: unknown tool ${call.name}` };
  } catch (e) {
    return { result: `Error: ${(e as Error).message}` };
  }
}
