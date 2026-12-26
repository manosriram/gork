import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type { Bot, Db } from "./db";
import type { Tool, ToolCall } from "./llm";
import { askApproval as ask, type ShellCard } from "./shell";
import { secrets } from "./secrets";
import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { filesDir, type FileRef } from "./phone";
import { newFile, pdfText } from "./filetools";

// ---- Accounts: any number, Gmail or any IMAP/SMTP provider. Passwords live in the OS keychain. ----

type Server = { host: string; port: number };
export type MailAccount = { id: string; email: string; label: string; provider: string; username: string; imap: Server; smtp: Server };

export const MAIL_PROVIDERS = [
  { id: "gmail", name: "Gmail", imap: { host: "imap.gmail.com", port: 993 }, smtp: { host: "smtp.gmail.com", port: 465 }, help: "Use an app password from myaccount.google.com/apppasswords (needs 2-Step Verification)." },
  { id: "icloud", name: "iCloud", imap: { host: "imap.mail.me.com", port: 993 }, smtp: { host: "smtp.mail.me.com", port: 587 }, help: "Use an app-specific password from account.apple.com." },
  { id: "fastmail", name: "Fastmail", imap: { host: "imap.fastmail.com", port: 993 }, smtp: { host: "smtp.fastmail.com", port: 465 }, help: "Use an app password from Fastmail's Settings › Privacy & Security." },
  { id: "yahoo", name: "Yahoo", imap: { host: "imap.mail.yahoo.com", port: 993 }, smtp: { host: "smtp.mail.yahoo.com", port: 465 }, help: "Use an app password from Yahoo's Account Security page." },
  { id: "custom", name: "Other (IMAP/SMTP)", imap: { host: "", port: 993 }, smtp: { host: "", port: 465 }, help: "Your provider's IMAP and SMTP servers. Port 993/465 use TLS, 143/587 use STARTTLS." },
];

/** Overridable in tests. */
export const mailSecrets = {
  get: (id: string) => secrets.get(`mail:${id}`),
  set: (id: string, value: string) => secrets.set(`mail:${id}`, value),
  delete: (id: string) => secrets.delete(`mail:${id}`),
};

export const mailAccounts = (db: Db): MailAccount[] => JSON.parse(db.getSetting("mail_accounts") ?? "[]");
const saveAccounts = (db: Db, list: MailAccount[]) => db.setSetting("mail_accounts", JSON.stringify(list));

const isHost = (h: unknown): h is string => typeof h === "string" && /^[a-z0-9.-]+$/i.test(h);
const isPort = (p: unknown): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536;

/** Validates, checks the login works (IMAP and SMTP), then saves. Returns an error message or the account. */
export async function addMailAccount(db: Db, body: Record<string, any>): Promise<string | MailAccount> {
  const p = MAIL_PROVIDERS.find((x) => x.id === body.provider);
  if (!p) return `provider must be one of: ${MAIL_PROVIDERS.map((x) => x.id).join(", ")}`;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "email must be an email address";
  const password = typeof body.password === "string" ? body.password.replace(/\s+/g, p.id === "gmail" ? "" : " ").trim() : "";
  if (!password) return "password is required";
  if (mailAccounts(db).some((a) => a.id === email)) return `${email} is already connected`;
  const custom = p.id === "custom";
  const imap = custom ? { host: body.imap_host, port: Number(body.imap_port) } : p.imap;
  const smtp = custom ? { host: body.smtp_host, port: Number(body.smtp_port) } : p.smtp;
  if (!isHost(imap.host) || !isPort(imap.port)) return "IMAP server and port are required";
  if (!isHost(smtp.host) || !isPort(smtp.port)) return "SMTP server and port are required";
  const username = typeof body.username === "string" && body.username.trim() ? body.username.trim() : email;
  const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 40) : p.id === "custom" ? email.split("@")[1]! : p.name;
  const acct: MailAccount = { id: email, email, label, provider: p.id, username, imap, smtp };
  try {
    await mailOps.verify(acct, password);
  } catch (e) {
    return `Couldn't sign in: ${(e as Error).message}`;
  }
  try {
    await mailSecrets.set(acct.id, password);
  } catch {
    return "No OS keychain on this machine to store the password";
  }
  saveAccounts(db, [...mailAccounts(db), acct]);
  return acct;
}

export async function removeMailAccount(db: Db, id: string) {
  const list = mailAccounts(db);
  if (!list.some((a) => a.id === id)) return false;
  saveAccounts(db, list.filter((a) => a.id !== id));
  drop(id);
  await mailSecrets.delete(id).catch(() => {});
  return true;
}

// ---- Talking to servers. `mailOps` is swapped for a fake in tests. ----

export type Summary = { account: string; mailbox: string; uid: number; from: string; subject: string; date: string; unread: boolean; preview?: string };
export type Full = Summary & { to: string; cc: string; text: string; attachments: string[]; rawAttachments?: Attachment[]; message_id?: string; references?: string[] };
/** The first ~200 characters of a message's text, from its content headers and the start of its body. */
export async function preview(raw: Buffer): Promise<string> {
  if (!raw.length) return "";
  try {
    const p = await simpleParser(raw, { skipImageLinks: true, skipTextToHtml: true });
    const text = p.text || (typeof p.html === "string" ? p.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ") : "");
    return text.replace(/\[?https?:\/\/\S+|\[[^\]]*\.(svg|png|jpe?g|gif)\]|[~=_-]{4,}/gi, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  } catch {
    return "";
  }
}
export type Search = { mailbox: string; query?: string; from?: string; unread?: boolean; since?: Date; limit: number };
/** A file to attach: from the files folder (`path`), or the bytes of a forwarded message's attachment (`content`). */
export type Outgoing = { to: string[]; cc: string[]; subject: string; body: string; reply?: { mailbox: string; uid: number }; files?: { filename: string; path?: string; content?: Buffer }[] };
export type Action = "read" | "unread" | "archive" | "trash" | "move";
export type Attachment = { filename: string; type: string; content: Buffer };

// A logged-in connection costs ~3 s (TLS, login, the first mailbox open); a search on an open one ~0.3 s. So each
// account keeps one, closed after IDLE_MS without use, dropped and redone if the server closes it.
const IDLE_MS = 5 * 60_000;
const pool = new Map<string, { conn: Promise<ImapFlow>; pass: string; idle?: ReturnType<typeof setTimeout> }>();

function connection(a: MailAccount, pass: string): Promise<ImapFlow> {
  const hit = pool.get(a.id);
  if (hit && hit.pass === pass) return hit.conn;
  if (hit) drop(a.id); // the password changed
  const conn = (async () => {
    const c = new ImapFlow({ host: a.imap.host, port: a.imap.port, secure: a.imap.port === 993, auth: { user: a.username, pass }, logger: false });
    c.on("close", () => pool.get(a.id)?.conn === conn && pool.delete(a.id));
    c.on("error", () => {}); // a dropped socket shows up as close
    await c.connect();
    return c;
  })();
  conn.catch(() => pool.get(a.id)?.conn === conn && pool.delete(a.id));
  pool.set(a.id, { conn, pass });
  return conn;
}

function drop(id: string) {
  const hit = pool.get(id);
  if (!hit) return;
  pool.delete(id);
  clearTimeout(hit.idle);
  hit.conn.then((c) => c.logout()).catch(() => {});
}

/** Opens the connections of every account in the background, so the first mail tool call finds one ready. */
export function warmMail(db: Db) {
  for (const a of mailAccounts(db)) void mailSecrets.get(a.id).then((p) => p && connection(a, p)).catch(() => {});
}

async function withImap<T>(a: MailAccount, pass: string, fn: (c: ImapFlow) => Promise<T>, fresh = false): Promise<T> {
  if (fresh) {
    // Checking new credentials: a connection of its own, never pooled.
    const c = new ImapFlow({ host: a.imap.host, port: a.imap.port, secure: a.imap.port === 993, auth: { user: a.username, pass }, logger: false });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.logout().catch(() => {});
    }
  }
  let c = await connection(a, pass);
  if (!c.usable) {
    drop(a.id);
    c = await connection(a, pass);
  }
  const hit = pool.get(a.id);
  if (hit) clearTimeout(hit.idle);
  try {
    return await fn(c);
  } finally {
    const h = pool.get(a.id);
    if (h) h.idle = setTimeout(() => drop(a.id), IDLE_MS);
  }
}

const mailboxCache = new WeakMap<ImapFlow, Promise<any[]>>();
function listMailboxes(c: ImapFlow): Promise<any[]> {
  let p = mailboxCache.get(c);
  if (!p) {
    p = c.list().catch((e) => {
      mailboxCache.delete(c);
      throw e;
    });
    mailboxCache.set(c, p);
  }
  return p;
}

async function special(c: ImapFlow, use: string) {
  return (await listMailboxes(c)).find((b) => b.specialUse === use)?.path;
}

const addr = (v: any) => (v ? (Array.isArray(v) ? v : [v]).map((x) => x.text).join(", ") : "");
const stripHtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ");

async function parseFull(accountId: string, mailbox: string, uid: number, source: Buffer, flags?: Set<string>): Promise<Full> {
  const p = await simpleParser(source);
  const refs = typeof p.references === "string" ? [p.references] : p.references;
  return {
    account: accountId,
    mailbox,
    uid,
    from: addr(p.from),
    to: addr(p.to),
    cc: addr(p.cc),
    subject: p.subject ?? "",
    date: p.date?.toISOString() ?? "",
    unread: !flags?.has("\\Seen"),
    text: (p.text || (p.html ? stripHtml(p.html) : "")).trim(),
    attachments: p.attachments.map((x) => x.filename ?? "attachment"),
    rawAttachments: p.attachments.map((x) => ({ filename: x.filename ?? "attachment", type: x.contentType, content: x.content })),
    message_id: p.messageId,
    references: refs,
  };
}

async function compose(a: MailAccount, pass: string, m: Outgoing): Promise<{ raw: Buffer; to: string[] }> {
  let subject = m.subject;
  let reply: { inReplyTo?: string; references?: string[] } = {};
  if (m.reply) {
    const orig = await mailOps.read(a, pass, m.reply.mailbox, m.reply.uid);
    if (orig.message_id) reply = { inReplyTo: orig.message_id, references: [...(orig.references ?? []), orig.message_id] };
    if (!subject) subject = /^re:/i.test(orig.subject) ? orig.subject : `Re: ${orig.subject}`;
  }
  const raw = await new MailComposer({ from: a.email, to: m.to, cc: m.cc, subject, text: m.body, attachments: m.files, ...reply }).compile().build();
  return { raw, to: [...m.to, ...m.cc] };
}

export const mailOps = {
  async verify(a: MailAccount, pass: string) {
    await withImap(a, pass, async () => {}, true);
    const t = nodemailer.createTransport({ host: a.smtp.host, port: a.smtp.port, secure: a.smtp.port === 465, auth: { user: a.username, pass } });
    await t.verify();
    t.close();
  },
  async search(a: MailAccount, pass: string, s: Search): Promise<Summary[]> {
    return withImap(a, pass, async (c) => {
      const lock = await c.getMailboxLock(s.mailbox);
      try {
        const q: any = {};
        if (s.query) Object.assign(q, a.provider === "gmail" ? { gmraw: s.query } : { or: [{ subject: s.query }, { body: s.query }, { from: s.query }] });
        if (s.from) q.from = s.from;
        if (s.unread) q.seen = false;
        if (s.since) q.since = s.since;
        const uids = ((await c.search(Object.keys(q).length ? q : { all: true }, { uid: true })) || []).slice(-s.limit);
        const out: Summary[] = [];
        const raw: Buffer[] = [];
        // The start of each message's text comes in the same request, so a bot can say what mail is about without
        // opening each one (the slowest part of "summarize my inbox"). BODY.PEEK leaves messages unread.
        if (uids.length)
          for await (const m of c.fetch(uids, { envelope: true, flags: true, headers: ["content-type", "content-transfer-encoding"], bodyParts: [{ key: "text", maxLength: 4000 }] }, { uid: true })) {
            out.push({
              account: a.id,
              mailbox: s.mailbox,
              uid: m.uid,
              from: m.envelope?.from?.map((x) => (x.name ? `${x.name} <${x.address}>` : x.address)).join(", ") ?? "",
              subject: m.envelope?.subject ?? "",
              date: m.envelope?.date ? new Date(m.envelope.date).toISOString() : "",
              unread: !m.flags?.has("\\Seen"),
            });
            raw.push(Buffer.concat([m.headers ?? Buffer.alloc(0), m.bodyParts?.get("text") ?? Buffer.alloc(0)]));
          }
        await Promise.all(out.map(async (m, i) => (m.preview = await preview(raw[i]))));
        return out.reverse();
      } finally {
        lock.release();
      }
    });
  },
  async read(a: MailAccount, pass: string, mailbox: string, uid: number): Promise<Full> {
    return withImap(a, pass, async (c) => {
      const lock = await c.getMailboxLock(mailbox);
      try {
        const m = await c.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
        if (!m || !m.source) throw new Error(`no message ${uid} in ${mailbox}`);
        return parseFull(a.id, mailbox, uid, m.source, m.flags);
      } finally {
        lock.release();
      }
    });
  },
  async send(a: MailAccount, pass: string, m: Outgoing) {
    const { raw, to } = await compose(a, pass, m);
    const t = nodemailer.createTransport({ host: a.smtp.host, port: a.smtp.port, secure: a.smtp.port === 465, auth: { user: a.username, pass } });
    await t.sendMail({ envelope: { from: a.email, to }, raw });
    t.close();
    // Gmail files sent mail itself; other servers need a copy in Sent.
    if (a.provider !== "gmail")
      await withImap(a, pass, async (c) => {
        const sent = await special(c, "\\Sent");
        if (sent) await c.append(sent, raw, ["\\Seen"]);
      }).catch(() => {});
  },
  async draft(a: MailAccount, pass: string, m: Outgoing) {
    const { raw } = await compose(a, pass, m);
    await withImap(a, pass, async (c) => {
      const drafts = await special(c, "\\Drafts");
      if (!drafts) throw new Error("this account has no Drafts folder");
      await c.append(drafts, raw, ["\\Draft", "\\Seen"]);
    });
  },
  async update(a: MailAccount, pass: string, mailbox: string, uids: number[], action: Action, to?: string) {
    await withImap(a, pass, async (c) => {
      if (action === "move" && !(await listMailboxes(c)).some((b) => b.path === to)) throw new Error(`no mailbox "${to}"; email_mailboxes lists them`);
      const target = action === "move" ? to : action === "trash" ? await special(c, "\\Trash") : action === "archive" ? (await special(c, "\\Archive")) ?? (await special(c, "\\All")) : undefined;
      if ((action === "trash" || action === "archive") && !target) throw new Error(`this account has no ${action === "trash" ? "Trash" : "Archive"} folder`);
      const lock = await c.getMailboxLock(mailbox);
      try {
        const set = uids.join(",");
        if (action === "read") await c.messageFlagsAdd(set, ["\\Seen"], { uid: true });
        else if (action === "unread") await c.messageFlagsRemove(set, ["\\Seen"], { uid: true });
        else await c.messageMove(set, target!, { uid: true });
      } finally {
        lock.release();
      }
    });
  },
  /** A message's attachments, with their bytes. */
  async attachments(a: MailAccount, pass: string, mailbox: string, uid: number): Promise<Attachment[]> {
    return withImap(a, pass, async (c) => {
      const lock = await c.getMailboxLock(mailbox);
      try {
        const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
        if (!m || !m.source) throw new Error(`no message ${uid} in ${mailbox}`);
        return (await simpleParser(m.source)).attachments.map((x) => ({ filename: x.filename ?? "attachment", type: x.contentType, content: x.content }));
      } finally {
        lock.release();
      }
    });
  },
  /** Folders and labels, with what each is for (\\Sent, \\Trash…) when the server says. */
  async mailboxes(a: MailAccount, pass: string): Promise<{ path: string; special?: string }[]> {
    return withImap(a, pass, async (c) => (await listMailboxes(c)).filter((b) => !b.flags?.has("\\Noselect")).map((b) => ({ path: b.path, special: b.specialUse || undefined })));
  },
  /** Every message of the thread this one is in, oldest first: found by Message-ID and References, in its mailbox and
   *  Sent (Gmail: All Mail, which holds both). Fetches matching UIDs in one pipelined IMAP request per mailbox. */
  async thread(a: MailAccount, pass: string, mailbox: string, uid: number): Promise<Full[]> {
    const first = await mailOps.read(a, pass, mailbox, uid);
    const ids = [...new Set([...(first.references ?? []), ...(first.message_id ? [first.message_id] : [])])].slice(-20);
    if (!ids.length) return [first];
    const found = new Map<string, Full>();
    await withImap(a, pass, async (c) => {
      const all = await special(c, "\\All");
      const places = all ? [all] : [...new Set([mailbox, (await special(c, "\\Sent")) ?? mailbox])];
      for (const box of places) {
        const lock = await c.getMailboxLock(box);
        const rawMsgs: { uid: number; source: Buffer; flags?: Set<string> }[] = [];
        try {
          const q = { or: [...ids.map((id) => ({ header: { "message-id": id } })), { header: { references: ids[0] } }] };
          const uids = ((await c.search(q, { uid: true })) || []).slice(-30);
          if (uids.length) {
            for await (const m of c.fetch(uids, { source: true, flags: true }, { uid: true })) {
              if (m.source) rawMsgs.push({ uid: m.uid, source: m.source, flags: m.flags });
            }
          }
        } finally {
          lock.release();
        }
        const parsed = await Promise.all(rawMsgs.map((m) => parseFull(a.id, box, m.uid, m.source, m.flags)));
        for (const m of parsed) found.set(m.message_id ?? `${box}/${m.uid}`, m);
      }
    });
    if (!found.size) found.set(first.message_id ?? "first", first);
    return [...found.values()].sort((x, y) => x.date.localeCompare(y.date));
  },
  /** Whether this account has sent mail to `address` before (searches Sent). */
  async sentTo(a: MailAccount, pass: string, address: string) {
    return withImap(a, pass, async (c) => {
      const sent = await special(c, "\\Sent");
      if (!sent) return false;
      const lock = await c.getMailboxLock(sent);
      try {
        return ((await c.search({ to: address }, { uid: true })) || []).length > 0;
      } finally {
        lock.release();
      }
    });
  },
};

// ---- Tools ----

export const hasEmail = (bot: Bot) => !!bot.is_master || bot.skills.includes("email");

export function mailGuide(db: Db) {
  const list = mailAccounts(db);
  if (!list.length) return "No email accounts are connected yet. If the user asks for email, tell them to add one in Integrations › Email on the Mac (Settings › Email on Android).";
  return `Email accounts you can use (pass the id as "account"):\n${list.map((a) => `- ${a.id} (${a.label})`).join("\n")}
Search before reading; read a message before replying to it. Prefer drafting when the user hasn't clearly asked to send.
After sending or forwarding, check it's in the Sent mailbox (email_search with that mailbox; email_mailboxes names it) before telling the user it went.
Sending, and moving mail to the Trash, may wait for the user's OK. Never send to anyone the user didn't ask you to write to.
To attach a file, pass its /api/files/… link in attachments: from a file the user attached in chat, or one phone_file_get copied over. Mail with attachments always waits for the user's OK.`;
}

/** Files to attach, from the links phone_file_get gives (/api/files/<name>). Only files in Gork's files folder. */
const MAX_ATTACH = 20 * 1024 * 1024;
function attachments(refs: string[]): { filename: string; path: string }[] | string {
  const out: { filename: string; path: string }[] = [];
  let total = 0;
  for (const r of refs) {
    const name = basename(decodeURIComponent(r.replace(/^.*\/api\/files\//, "").replace(/[)\s]+$/, "")));
    const path = join(filesDir(), name);
    if (!name || !existsSync(path)) return `no file "${r}": attach an /api/files/… link from the chat or phone_file_get`;
    total += statSync(path).size;
    out.push({ filename: name.replace(/^\d+-/, ""), path });
  }
  return total > MAX_ATTACH ? "attachments are over 20 MB together; send fewer" : out;
}

const acctProp = (db: Db) => ({ type: "string", enum: mailAccounts(db).map((a) => a.id), description: "Account id" });
const outgoing = (db: Db) => ({
  account: acctProp(db),
  to: { type: "array", items: { type: "string" }, description: "Recipient addresses" },
  cc: { type: "array", items: { type: "string" } },
  subject: { type: "string", description: "Subject (may be empty when replying: it becomes Re: …)" },
  body: { type: "string", description: "Plain-text body" },
  reply_to_uid: { type: "number", description: "uid of the message this replies to (threads it)" },
  mailbox: { type: "string", description: "Mailbox of reply_to_uid (default INBOX)" },
  attachments: { type: "array", items: { type: "string" }, description: "Files to attach: /api/files/… links from files the user attached or phone_file_get copied" },
});

export function mailTools(db: Db): Tool[] {
  if (!mailAccounts(db).length) return [];
  const fn = (name: string, description: string, properties: object, required: string[]): Tool => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  return [
    fn("email_search", "List messages, newest first, each with the start of its text: often enough to say what it is about without email_read. With no account, searches every account.", {
      account: acctProp(db),
      mailbox: { type: "string", description: "Default INBOX" },
      query: { type: "string", description: "Words to look for (Gmail accounts take Gmail search syntax)" },
      from: { type: "string" },
      unread_only: { type: "boolean" },
      since: { type: "string", description: "YYYY-MM-DD" },
      limit: { type: "number", description: "Default 20, max 50" },
    }, []),
    fn("email_read", "Read one message in full.", { account: acctProp(db), uid: { type: "number" }, mailbox: { type: "string", description: "Default INBOX" } }, ["account", "uid"]),
    fn("email_draft", "Save a draft in the account's Drafts folder for the user to review and send.", outgoing(db), ["account", "to", "body"]),
    fn("email_send", "Send an email as the user.", outgoing(db), ["account", "to", "body"]),
    fn("email_update", "Mark messages read or unread, archive them, move them to another mailbox, or move them to the Trash.", {
      account: acctProp(db),
      uids: { type: "array", items: { type: "number" } },
      action: { type: "string", enum: ["read", "unread", "archive", "trash", "move"] },
      mailbox: { type: "string", description: "Default INBOX" },
      to: { type: "string", description: "For move: the target mailbox, as email_mailboxes lists it" },
    }, ["account", "uids", "action"]),
    fn("email_thread", "Read a message's whole conversation, oldest first, with quoted text trimmed.", { account: acctProp(db), uid: { type: "number" }, mailbox: { type: "string", description: "Default INBOX" } }, ["account", "uid"]),
    fn("email_attachment", "Save a message's attachment to the chat as a file link (and its text, for small PDFs and text files), to read it, forward it or run it through pdf_tool.", {
      account: acctProp(db), uid: { type: "number" }, mailbox: { type: "string", description: "Default INBOX" },
      name: { type: "string", description: "The attachment's file name, as email_read lists it (default: the first)" },
    }, ["account", "uid"]),
    fn("email_forward", "Forward a message, with its attachments, adding a note on top.", {
      account: acctProp(db), uid: { type: "number" }, mailbox: { type: "string", description: "Default INBOX" },
      to: { type: "array", items: { type: "string" } }, note: { type: "string", description: "Your text above the forwarded message" },
    }, ["account", "uid", "to"]),
    fn("email_mailboxes", "List an account's folders and labels.", { account: acctProp(db) }, ["account"]),
  ];
}
export const MAIL_TOOL_NAMES = new Set(["email_search", "email_read", "email_draft", "email_send", "email_update", "email_thread", "email_attachment", "email_forward", "email_mailboxes"]);

const TEXT_CAP = 8000;

/** A reply without what it quotes: lines from "On … wrote:" (or an "Original Message" line) on, and "> " lines, go. */
export function trimQuoted(text: string): string {
  const lines = text.split("\n");
  const cut = lines.findIndex((l) => /^On .{4,200} wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message\s*-{2,}$/i.test(l.trim()));
  return (cut >= 0 ? lines.slice(0, cut) : lines).filter((l) => !/^\s*>/.test(l)).join("\n").trim();
}
const ATTACH_TEXT = 8000; // how much of an attachment's text comes back with its link
const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).map(String).map((s) => s.trim()).filter(Boolean);
const isAddr = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

/** Runs one email tool call. Sends and trashing go through the approval card (as `card`). */
export async function runMailTool(db: Db, bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<{ result: string; card?: ShellCard; files?: FileRef[] }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  const accounts = mailAccounts(db);
  const pick = (id: unknown) => accounts.find((x) => x.id === String(id ?? "").toLowerCase());
  const pass = async (acct: MailAccount) => {
    const p = await mailSecrets.get(acct.id);
    if (!p) throw new Error(`no password stored for ${acct.id}; reconnect it in Integrations › Email on the Mac`);
    return p;
  };
  const mailbox = typeof a.mailbox === "string" && a.mailbox.trim() ? a.mailbox.trim() : "INBOX";
  try {
    switch (call.name) {
      case "email_search": {
        const targets = a.account ? [pick(a.account)] : accounts;
        if (targets.some((t) => !t)) return { result: `Error: unknown account ${a.account}` };
        const since = typeof a.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.since) ? new Date(a.since + "T00:00:00") : undefined;
        const s: Search = { mailbox, query: a.query || undefined, from: a.from || undefined, unread: !!a.unread_only, since, limit: Math.min(50, Math.max(1, Number(a.limit) || 20)) };
        const results = await Promise.all(targets.map(async (t) => mailOps.search(t!, await pass(t!), s).catch((e) => `${t!.id}: ${(e as Error).message}`)));
        const found = results.flatMap((r) => (typeof r === "string" ? [] : r)).sort((x, y) => y.date.localeCompare(x.date)).slice(0, s.limit);
        const errs = results.filter((r) => typeof r === "string");
        const lines = found.map((m) => `[${m.account} uid ${m.uid}]${m.unread ? " (unread)" : ""} ${m.date.slice(0, 16).replace("T", " ")} · ${m.from} · ${m.subject || "(no subject)"}${m.preview ? `\n    ${m.preview}` : ""}`);
        return { result: [lines.length ? lines.join("\n") : "No messages found.", ...errs.map((e) => `Error for ${e}`)].join("\n") };
      }
      case "email_read": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const m = await mailOps.read(acct, await pass(acct), mailbox, Number(a.uid));
        const text = m.text.length > TEXT_CAP ? m.text.slice(0, TEXT_CAP) + "\n…(cut)" : m.text;
        return { result: `From: ${m.from}\nTo: ${m.to}${m.cc ? `\nCc: ${m.cc}` : ""}\nDate: ${m.date}\nSubject: ${m.subject}${m.attachments.length ? `\nAttachments: ${m.attachments.join(", ")}` : ""}\n\n${text}` };
      }
      case "email_draft":
      case "email_send": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const to = list(a.to), cc = list(a.cc);
        const bad = [...to, ...cc].find((x) => !isAddr(x));
        if (!to.length) return { result: "Error: to is required" };
        if (bad) return { result: `Error: ${bad} is not an email address` };
        const body = typeof a.body === "string" ? a.body : "";
        if (!body.trim()) return { result: "Error: body is required" };
        const files = attachments(list(a.attachments));
        if (typeof files === "string") return { result: `Error: ${files}` };
        const m: Outgoing = { to, cc, subject: typeof a.subject === "string" ? a.subject : "", body, reply: a.reply_to_uid ? { mailbox, uid: Number(a.reply_to_uid) } : undefined, files };
        const p = await pass(acct);
        const send = call.name === "email_send";
        const summary = `From: ${acct.email}\nTo: ${to.join(", ")}${cc.length ? `\nCc: ${cc.join(", ")}` : ""}\nSubject: ${m.subject || (m.reply ? "(reply)" : "(no subject)")}${files.length ? `\nAttached: ${files.map((f) => f.filename).join(", ")}` : ""}\n\n${body}`;
        const c: ShellCard = { id: call.id, kind: "email", command: summary, reason: send ? `Send email to ${to.join(", ")}` : `Draft to ${to.join(", ")}`, status: "running" };
        if (send) {
          // Auto mode sends to people you've written to before; anything else, and any file from the phone, waits for the user.
          const known = bot.auto_mode && !files.length && (await Promise.all([...to, ...cc].map((x) => mailOps.sentTo(acct, p, x)))).every(Boolean);
          if (!known) {
            const ok = await ask(bot, c, conversationId, card);
            if (!ok) return { result: "The user did not approve sending this email, so it wasn't sent. Don't retry; offer to save it as a draft.", card: { ...c, status: "denied" } };
          } else card(c);
          await mailOps.send(acct, p, m);
        } else {
          card(c);
          await mailOps.draft(acct, p, m);
        }
        const done: ShellCard = { ...c, status: "done", output: send ? "Sent" : "Saved to Drafts" };
        card(done);
        return { result: send ? "Sent." : "Draft saved in the account's Drafts folder.", card: done };
      }
      case "email_update": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const uids = (Array.isArray(a.uids) ? a.uids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
        const action = a.action as Action;
        if (!uids.length) return { result: "Error: uids is required" };
        if (!["read", "unread", "archive", "trash", "move"].includes(action)) return { result: "Error: action must be read, unread, archive, trash or move" };
        const p = await pass(acct);
        if (action === "move") {
          const to = typeof a.to === "string" ? a.to.trim() : "";
          if (!to) return { result: "Error: to is required for move: the target mailbox, as email_mailboxes lists it" };
          await mailOps.update(acct, p, mailbox, uids, "move", to);
          return { result: `Moved ${uids.length} message(s) to ${to}.` };
        }
        if (action === "trash") {
          const c: ShellCard = { id: call.id, kind: "email", command: `Move ${uids.length} message${uids.length > 1 ? "s" : ""} in ${acct.email} / ${mailbox} to the Trash (uid ${uids.join(", ")})`, reason: "Move email to the Trash", status: "running" };
          if (!bot.auto_mode && !(await ask(bot, c, conversationId, card))) return { result: "The user did not approve, so nothing was moved.", card: { ...c, status: "denied" } };
          await mailOps.update(acct, p, mailbox, uids, action);
          const done: ShellCard = { ...c, status: "done", output: "Moved to Trash" };
          card(done);
          return { result: "Moved to the Trash.", card: done };
        }
        await mailOps.update(acct, p, mailbox, uids, action);
        return { result: `Done: ${action} ${uids.length} message(s).` };
      }
      case "email_mailboxes": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const boxes = await mailOps.mailboxes(acct, await pass(acct));
        return { result: boxes.map((b) => `${b.path}${b.special ? ` (${b.special.replace("\\", "")})` : ""}`).join("\n") || "No mailboxes." };
      }
      case "email_thread": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const msgs = await mailOps.thread(acct, await pass(acct), mailbox, Number(a.uid));
        // Newest messages matter most: when it's long, the oldest are shortened first.
        const parts = msgs.map((m) => `--- ${m.date.slice(0, 16).replace("T", " ")} · From: ${m.from}${m.attachments.length ? ` · Attachments: ${m.attachments.join(", ")}` : ""}\n${trimQuoted(m.text) || "(no text)"}`);
        let total = parts.reduce((n, p) => n + p.length, 0);
        for (let i = 0; i < parts.length - 1 && total > TEXT_CAP * 2; i++) {
          const short = parts[i].slice(0, 400) + (parts[i].length > 400 ? "…" : "");
          total -= parts[i].length - short.length;
          parts[i] = short;
        }
        return { result: `Subject: ${msgs[0]?.subject ?? ""}\n${msgs.length} message${msgs.length === 1 ? "" : "s"}, oldest first:\n\n${parts.join("\n\n")}` };
      }
      case "email_attachment": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const all = await mailOps.attachments(acct, await pass(acct), mailbox, Number(a.uid));
        if (!all.length) return { result: "Error: that message has no attachments" };
        const want = typeof a.name === "string" ? a.name.trim().toLowerCase() : "";
        const att = want ? all.find((x) => x.filename.toLowerCase() === want) ?? all.find((x) => x.filename.toLowerCase().includes(want)) : all[0];
        if (!att) return { result: `Error: no attachment "${a.name}". It has: ${all.map((x) => x.filename).join(", ")}` };
        if (att.content.length > MAX_ATTACH) return { result: "Error: that attachment is over 20 MB" };
        const out = newFile(att.filename);
        await Bun.write(out.path, att.content);
        const ref: FileRef = out.ref();
        // Small PDFs and text files come back with their text, so the bot can read them straight away.
        let text = "";
        if (/pdf/.test(att.type) && att.content.length < 5 * 1024 * 1024) text = await pdfText(out.path, 10).catch(() => "");
        else if (/^text\/|json|csv|xml/.test(att.type)) text = att.content.toString("utf8");
        const body = text ? `\n\n${text.slice(0, ATTACH_TEXT)}${text.length > ATTACH_TEXT ? "\n… (cut off)" : ""}` : "";
        return { result: `Saved [${ref.name}](${ref.url}) (${Math.ceil(ref.size / 1024)} KB). The user sees it under your reply; attach it with that link.${body}`, files: [ref] };
      }
      case "email_forward": {
        const acct = pick(a.account);
        if (!acct) return { result: `Error: unknown account ${a.account}` };
        const to = list(a.to);
        if (!to.length) return { result: "Error: to is required" };
        const bad = to.find((x) => !isAddr(x));
        if (bad) return { result: `Error: ${bad} is not an email address` };
        const p = await pass(acct);
        const orig = await mailOps.read(acct, p, mailbox, Number(a.uid));
        const rawAtts = orig.attachments.length ? (orig.rawAttachments ?? (await mailOps.attachments(acct, p, mailbox, Number(a.uid)))) : [];
        const files = rawAtts.map((x) => ({ filename: x.filename, content: x.content }));
        const note = typeof a.note === "string" ? a.note.trim() : "";
        const subject = /^fwd?:/i.test(orig.subject) ? orig.subject : `Fwd: ${orig.subject}`;
        const body = `${note ? note + "\n\n" : ""}---------- Forwarded message ----------\nFrom: ${orig.from}\nDate: ${orig.date}\nSubject: ${orig.subject}\nTo: ${orig.to}\n\n${orig.text}`;
        const m: Outgoing = { to, cc: [], subject, body, files };
        const c: ShellCard = { id: call.id, kind: "email", command: `From: ${acct.email}\nTo: ${to.join(", ")}\nSubject: ${subject}${files.length ? `\nAttached: ${files.map((f) => f.filename).join(", ")}` : ""}\n\n${note || "(no note)"}`, reason: `Forward email to ${to.join(", ")}`, status: "running" };
        // The same rule as sending: Auto mode forwards to people you've written to before, without attachments; else it asks.
        const known = bot.auto_mode && !files.length && (await Promise.all(to.map((x) => mailOps.sentTo(acct, p, x)))).every(Boolean);
        if (!known) {
          if (!(await ask(bot, c, conversationId, card))) return { result: "The user did not approve forwarding this email, so it wasn't sent. Don't retry; ask them what to do.", card: { ...c, status: "denied" } };
        } else card(c);
        await mailOps.send(acct, p, m);
        const done: ShellCard = { ...c, status: "done", output: "Forwarded" };
        card(done);
        return { result: "Forwarded.", card: done };
      }
    }
    return { result: `Error: unknown tool ${call.name}` };
  } catch (e) {
    return { result: `Error: ${(e as Error).message}` };
  }
}
