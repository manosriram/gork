import { afterEach, beforeEach, expect, test } from "bun:test";
import { openDb, type Bot, type Db } from "./db";
import { addMailAccount, mailAccounts, mailGuide, mailOps, mailSecrets, mailTools, removeMailAccount, runMailTool, trimQuoted, type MailAccount, type Outgoing } from "./mail";
import { approvals } from "./shell";

// Fake servers and keychain: no network, no real keychain.
const real = { ...mailOps }, realSecrets = { ...mailSecrets };
let store: Map<string, string>;
let sent: { account: string; m: Outgoing }[];
let drafts: Outgoing[];
let moved: string[];
let knownRecipients: Set<string>;

beforeEach(() => {
  store = new Map();
  sent = [];
  drafts = [];
  moved = [];
  knownRecipients = new Set(["bob@example.com"]);
  Object.assign(mailSecrets, {
    get: async (id: string) => store.get(id) ?? null,
    set: async (id: string, v: string) => void store.set(id, v),
    delete: async (id: string) => store.delete(id),
  });
  Object.assign(mailOps, {
    verify: async (_a: MailAccount, pass: string) => {
      if (pass !== "right") throw new Error("Invalid credentials");
    },
    search: async (a: MailAccount) =>
      a.provider === "gmail"
        ? [{ account: a.id, mailbox: "INBOX", uid: 7, from: "Ann <ann@x.com>", subject: "Lunch?", date: "2026-12-10T10:00:00.000Z", unread: true }]
        : [{ account: a.id, mailbox: "INBOX", uid: 3, from: "bank@y.com", subject: "Statement", date: "2026-12-11T09:00:00.000Z", unread: false }],
    send: async (a: MailAccount, _p: string, m: Outgoing) => void sent.push({ account: a.id, m }),
    draft: async (_a: MailAccount, _p: string, m: Outgoing) => void drafts.push(m),
    update: async (_a: MailAccount, _p: string, mb: string, uids: number[], action: string) => void moved.push(`${action}:${mb}:${uids}`),
    sentTo: async (_a: MailAccount, _p: string, x: string) => knownRecipients.has(x),
  });
});
afterEach(() => {
  Object.assign(mailOps, real);
  Object.assign(mailSecrets, realSecrets);
});

async function twoAccounts() {
  const db = openDb(":memory:", { starters: true });
  expect(await addMailAccount(db, { provider: "gmail", email: "Me@Gmail.com", password: "ri ght" })).toMatchObject({ id: "me@gmail.com", label: "Gmail", imap: { host: "imap.gmail.com" } });
  expect(await addMailAccount(db, { provider: "custom", email: "me@work.dev", password: "right", imap_host: "mail.work.dev", imap_port: 993, smtp_host: "mail.work.dev", smtp_port: 587 })).toMatchObject({ label: "work.dev", smtp: { port: 587 } });
  return db;
}
const gork = (db: Db, patch: Partial<Bot> = {}) => ({ ...db.bots().find((b) => b.is_master)!, ...patch });
const call = (name: string, args: object) => ({ id: "c" + Math.random(), name, arguments: JSON.stringify(args) });

test("several accounts connect, Gmail and custom IMAP/SMTP; bad input and bad logins are refused", async () => {
  const db = await twoAccounts();
  expect(mailAccounts(db).map((a) => a.id)).toEqual(["me@gmail.com", "me@work.dev"]);
  expect(store.get("me@gmail.com")).toBe("right"); // Gmail app passwords are pasted with spaces
  expect(await addMailAccount(db, { provider: "gmail", email: "me@gmail.com", password: "right" })).toContain("already connected");
  expect(await addMailAccount(db, { provider: "aol", email: "a@b.co", password: "x" })).toContain("provider must be");
  expect(await addMailAccount(db, { provider: "gmail", email: "nope", password: "x" })).toContain("email address");
  expect(await addMailAccount(db, { provider: "custom", email: "a@b.co", password: "right", imap_host: "bad host!", imap_port: 993 })).toContain("IMAP server");
  expect(await addMailAccount(db, { provider: "fastmail", email: "a@b.co", password: "wrong" })).toBe("Couldn't sign in: Invalid credentials");
  expect(mailAccounts(db)).toHaveLength(2);
  expect(await removeMailAccount(db, "me@work.dev")).toBe(true);
  expect(store.has("me@work.dev")).toBe(false);
  expect(await removeMailAccount(db, "me@work.dev")).toBe(false);
});

test("tools and guide appear only once an account exists, listing every account", async () => {
  expect(mailTools(openDb(":memory:", { starters: true }))).toEqual([]);
  const db = await twoAccounts();
  expect(mailTools(db).map((t) => t.function.name)).toEqual(["email_search", "email_read", "email_draft", "email_send", "email_update", "email_thread", "email_attachment", "email_forward", "email_mailboxes"]);
  expect(mailGuide(db)).toContain("me@gmail.com (Gmail)");
  expect(mailGuide(db)).toContain("me@work.dev (work.dev)");
});

test("search with no account covers all accounts, newest first", async () => {
  const db = await twoAccounts();
  const r = await runMailTool(db, gork(db), call("email_search", {}), 1, () => {});
  expect(r.result.split("\n")).toEqual([
    "[me@work.dev uid 3] 2026-12-11 09:00 · bank@y.com · Statement",
    "[me@gmail.com uid 7] (unread) 2026-12-10 10:00 · Ann <ann@x.com> · Lunch?",
  ]);
});

async function answerNext(ok: boolean) {
  while (!approvals.list().length) await Bun.sleep(2);
  const [a] = approvals.list();
  expect(a.kind).toBe("email");
  approvals.answer(a.id, ok);
  return a;
}

test("sending asks first; approved sends, denied doesn't", async () => {
  const db = await twoAccounts();
  const args = { account: "me@gmail.com", to: ["bob@example.com"], subject: "Hi", body: "Hello Bob" };
  const p = runMailTool(db, gork(db), call("email_send", args), 1, () => {});
  expect((await answerNext(true)).command).toContain("To: bob@example.com\nSubject: Hi\n\nHello Bob");
  expect((await p).card?.status).toBe("done");
  expect(sent).toHaveLength(1);

  const q = runMailTool(db, gork(db), call("email_send", args), 1, () => {});
  await answerNext(false);
  expect((await q).card?.status).toBe("denied");
  expect(sent).toHaveLength(1);
});

test("auto mode sends to known recipients directly but still asks for someone new", async () => {
  const db = await twoAccounts();
  const bot = gork(db, { auto_mode: true });
  await runMailTool(db, bot, call("email_send", { account: "me@gmail.com", to: ["bob@example.com"], body: "hi" }), 1, () => {});
  expect(sent).toHaveLength(1);
  expect(approvals.list()).toEqual([]);
  const p = runMailTool(db, bot, call("email_send", { account: "me@gmail.com", to: ["bob@example.com"], cc: ["stranger@z.com"], body: "hi" }), 1, () => {});
  await answerNext(true);
  await p;
  expect(sent).toHaveLength(2);
});

test("drafts never ask; trash asks unless auto mode; bad arguments are errors", async () => {
  const db = await twoAccounts();
  const d = await runMailTool(db, gork(db), call("email_draft", { account: "me@work.dev", to: "ann@x.com", body: "draft", reply_to_uid: 3 }), 1, () => {});
  expect(d.result).toContain("Draft saved");
  expect(drafts[0]).toMatchObject({ to: ["ann@x.com"], reply: { mailbox: "INBOX", uid: 3 } });

  const t = runMailTool(db, gork(db), call("email_update", { account: "me@gmail.com", uids: [7], action: "trash" }), 1, () => {});
  await answerNext(true);
  await t;
  await runMailTool(db, gork(db, { auto_mode: true }), call("email_update", { account: "me@gmail.com", uids: [8], action: "trash" }), 1, () => {});
  await runMailTool(db, gork(db), call("email_update", { account: "me@gmail.com", uids: [9], action: "read" }), 1, () => {});
  expect(moved).toEqual(["trash:INBOX:7", "trash:INBOX:8", "read:INBOX:9"]);

  expect((await runMailTool(db, gork(db), call("email_send", { account: "x@y.z", to: ["a@b.co"], body: "x" }), 1, () => {})).result).toContain("unknown account");
  expect((await runMailTool(db, gork(db), call("email_send", { account: "me@gmail.com", to: ["not-an-address"], body: "x" }), 1, () => {})).result).toContain("not an email address");
  expect(approvals.list()).toEqual([]);
});

test("mail API: list providers and accounts, add, remove", async () => {
  const { createServer } = await import("./main");
  const db = openDb(":memory:", { starters: true });
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, scheduler: false });
  try {
    const u = (p: string) => new URL(p, srv.url);
    const add = await fetch(u("/api/mail/accounts"), { method: "POST", body: JSON.stringify({ provider: "icloud", email: "me@icloud.com", password: "right" }) });
    expect(add.status).toBe(201);
    expect((await fetch(u("/api/mail/accounts"), { method: "POST", body: JSON.stringify({ provider: "icloud", email: "me2@icloud.com", password: "bad" }) })).status).toBe(400);
    const list = await (await fetch(u("/api/mail"))).json();
    expect(list.providers.map((p: any) => p.id)).toContain("custom");
    expect(list.accounts.map((a: any) => a.id)).toEqual(["me@icloud.com"]);
    expect(JSON.stringify(list)).not.toContain("right"); // never returns passwords
    expect((await fetch(u("/api/mail/accounts/me%40icloud.com"), { method: "DELETE" })).status).toBe(200);
    expect((await fetch(u("/api/mail/accounts/me%40icloud.com"), { method: "DELETE" })).status).toBe(404);
  } finally {
    srv.stop(true);
  }
});

test("attachments: files copied from the phone go along, always ask, and other paths are refused", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(`${tmpdir()}/gork-mail-`);
  const old = process.env.GORK_DATA;
  process.env.GORK_DATA = dir;
  mkdirSync(`${dir}/files`);
  writeFileSync(`${dir}/files/23-scan_0042.pdf`, "%PDF");
  const db = await twoAccounts();
  const bot = gork(db, { auto_mode: true }); // even in Auto mode, to someone known
  const args = { account: "me@gmail.com", to: ["bob@example.com"], body: "Here you go", attachments: ["[scan_0042.pdf](/api/files/23-scan_0042.pdf)"] };
  const p = runMailTool(db, bot, call("email_send", args), 1, () => {});
  expect((await answerNext(true)).command).toContain("Attached: scan_0042.pdf");
  await p;
  expect(sent[0].m.files).toEqual([{ filename: "scan_0042.pdf", path: `${dir}/files/23-scan_0042.pdf` }]);
  for (const bad of ["/etc/passwd", "/api/files/../../gork.db", "nope.pdf"])
    expect((await runMailTool(db, bot, call("email_send", { ...args, attachments: [bad] }), 1, () => {})).result).toContain("Error: no file");
  expect(sent).toHaveLength(1);
  process.env.GORK_DATA = old;
  rmSync(dir, { recursive: true, force: true });
});

const full = (uid: number, over: object = {}) => ({ account: "me@gmail.com", mailbox: "INBOX", uid, from: "Ann <ann@x.com>", to: "me@gmail.com", cc: "", subject: "Trip", date: `2026-12-1${uid}T10:00:00.000Z`, unread: false, text: `message ${uid}`, attachments: [] as string[], ...over });

test("email_thread reads the conversation oldest first, without the quoted text", async () => {
  const db = await twoAccounts();
  (mailOps as any).thread = async () => [
    full(1, { text: "Shall we go to Goa?" }),
    full(2, { from: "me@gmail.com", text: "Yes, in March.\n\nOn Mon, 11 Dec 2026 at 10:00, Ann <ann@x.com> wrote:\n> Shall we go to Goa?" }),
  ];
  const r = await runMailTool(db, gork(db), call("email_thread", { account: "me@gmail.com", uid: 2 }), 1, () => {});
  expect(r.result).toContain("2 messages, oldest first");
  expect(r.result.indexOf("Shall we go to Goa?")).toBeLessThan(r.result.indexOf("Yes, in March."));
  expect(r.result.match(/Shall we go to Goa\?/g)).toHaveLength(1); // the quote is trimmed
  expect(trimQuoted("ok\n> old\nthanks")).toBe("ok\nthanks");
});

test("email_attachment saves the file under the reply and reads text attachments", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const prev = process.env.GORK_DATA;
  process.env.GORK_DATA = mkdtempSync(join(tmpdir(), "gork-mail-"));
  try {
    const db = await twoAccounts();
    (mailOps as any).attachments = async () => [{ filename: "invoice.csv", type: "text/csv", content: Buffer.from("item,amount\nhosting,1200") }, { filename: "logo.png", type: "image/png", content: Buffer.from("png") }];
    const r = await runMailTool(db, gork(db), call("email_attachment", { account: "me@gmail.com", uid: 7, name: "invoice" }), 1, () => {});
    expect(r.files).toHaveLength(1);
    expect(r.files![0]).toMatchObject({ name: "invoice.csv", url: expect.stringMatching(/^\/api\/files\//) });
    expect(r.result).toContain("hosting,1200");
    expect((await runMailTool(db, gork(db), call("email_attachment", { account: "me@gmail.com", uid: 7, name: "contract.pdf" }), 1, () => {})).result).toContain("It has: invoice.csv, logo.png");
  } finally {
    rmSync(process.env.GORK_DATA!, { recursive: true, force: true });
    process.env.GORK_DATA = prev;
  }
});

test("email_forward asks like sending does, and carries the attachments", async () => {
  const db = await twoAccounts();
  (mailOps as any).read = async () => full(7, { subject: "Tickets", attachments: ["ticket.pdf"] });
  (mailOps as any).attachments = async () => [{ filename: "ticket.pdf", type: "application/pdf", content: Buffer.from("%PDF") }];
  const pending = runMailTool(db, gork(db, { auto_mode: true }), call("email_forward", { account: "me@gmail.com", uid: 7, to: ["bob@example.com"], note: "For Friday" }), 1, () => {});
  while (!approvals.list().length) await Bun.sleep(5); // a known recipient, but attachments always ask
  approvals.answer(approvals.list()[0].id, true);
  expect((await pending).result).toBe("Forwarded.");
  expect(sent[0].m).toMatchObject({ to: ["bob@example.com"], subject: "Fwd: Tickets" });
  expect(sent[0].m.body).toStartWith("For Friday\n\n---------- Forwarded message ----------");
  expect(sent[0].m.files![0].filename).toBe("ticket.pdf");
});

test("email_update moves to another mailbox; email_mailboxes lists them", async () => {
  const db = await twoAccounts();
  (mailOps as any).mailboxes = async () => [{ path: "INBOX" }, { path: "Receipts" }, { path: "[Gmail]/Sent Mail", special: "\\Sent" }];
  expect((await runMailTool(db, gork(db), call("email_mailboxes", { account: "me@gmail.com" }), 1, () => {})).result).toBe("INBOX\nReceipts\n[Gmail]/Sent Mail (Sent)");
  expect((await runMailTool(db, gork(db), call("email_update", { account: "me@gmail.com", uids: [7], action: "move" }), 1, () => {})).result).toContain("to is required");
  expect((await runMailTool(db, gork(db), call("email_update", { account: "me@gmail.com", uids: [7, 8], action: "move", to: "Receipts" }), 1, () => {})).result).toBe("Moved 2 message(s) to Receipts.");
  expect(moved).toEqual(["move:INBOX:7,8"]);
});

test("a search preview is the start of the text, without links, from plain or HTML bodies", async () => {
  const { preview } = await import("./mail");
  const plain = Buffer.from("Content-Type: text/plain; charset=utf-8\r\n\r\nHi Mano, your order shipped. Track it: https://x.example/t?id=1 ~~~~~~ Thanks");
  expect(await preview(plain)).toBe("Hi Mano, your order shipped. Track it: Thanks");
  const html = Buffer.from("Content-Type: text/html\r\nContent-Transfer-Encoding: base64\r\n\r\n" + Buffer.from("<style>p{}</style><p>Your <b>invoice</b> is ready</p>").toString("base64"));
  expect(await preview(html)).toContain("invoice is ready");
  expect(await preview(Buffer.alloc(0))).toBe("");
});
