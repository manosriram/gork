import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserConfig, closeBrowser, runBrowserTool } from "./browser";
import { openDb, type Bot } from "./db";
import { brandOf, handle, openCard, seal, validateCard } from "./payments";
import { secrets } from "./secrets";
import { approvals, type ShellCard } from "./shell";

// Secrets in memory, so the tests never touch the real keychain.
const real = { ...secrets }, store = new Map<string, string>();
Object.assign(secrets, { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => store.delete(k) });

const FORM = `<!doctype html><title>Checkout</title>
<h1>Pay ₹1,250</h1>
<label>Card number <input id="num"></label>
<label>Expiry <input id="exp"></label>
<label>CVC <input id="cvc"></label>
<button onclick="document.querySelector('#out').textContent='Paid with ' + document.querySelector('#num').value.slice(-4) + ' exp ' + document.querySelector('#exp').value">Pay ₹1,250</button>
<p id="out">Not paid</p>`;
let server: ReturnType<typeof Bun.serve>, profile: string;
beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: () => new Response(FORM, { headers: { "content-type": "text/html" } }) });
  profile = mkdtempSync(join(tmpdir(), "gork-chrome-"));
  Object.assign(browserConfig, { profile, headless: true });
});
afterAll(async () => {
  await closeBrowser();
  server.stop(true);
  rmSync(profile, { recursive: true, force: true });
  Object.assign(secrets, real);
});

test("cards are checked: number, expiry, code", () => {
  const now = new Date(2026, 11, 13);
  expect(validateCard({ number: "4242 4242 4242 4241", exp: "08/29", cvc: "123" }, now)).toBe("That card number doesn't look right");
  expect(validateCard({ number: "4242424242424242", exp: "11/26", cvc: "123" }, now)).toBe("That card has expired");
  expect(validateCard({ number: "4242424242424242", exp: "8/2029", cvc: "12" }, now)).toBe("The security code is 3 or 4 digits");
  expect(validateCard({ number: "4242-4242-4242-4242", exp: "8/2029", cvc: "123", label: "Personal" }, now)).toEqual({
    card: { label: "Personal", brand: "visa", last4: "4242", exp: "08/29" },
    secret: { number: "4242424242424242", cvc: "123", exp: "08/29", name: "" },
  });
  expect([brandOf("5555555555554444"), brandOf("378282246310005"), brandOf("6522000000000000")]).toEqual(["mastercard", "amex", "rupay"]);
});

test("a card is sealed at rest and opens only with the vault key", async () => {
  const db = openDb(":memory:", { starters: true });
  const { sealed, iv } = await seal({ number: "4242424242424242", cvc: "123", exp: "08/29", name: "Ann" });
  expect(Buffer.from(sealed).toString("latin1")).not.toContain("4242424242424242");
  const c = db.addCard({ label: "Personal", brand: "visa", last4: "4242", exp: "08/29" }, sealed, iv);
  expect(handle(c)).toBe("visa-4242");
  expect(JSON.stringify(db.cards())).not.toContain("4242424242424242");
  expect(await openCard(db, c.id)).toMatchObject({ number: "4242424242424242", cvc: "123" });
});

test("browser_pay asks first (even in Auto mode), fills the form, pays, and never shows the card to the model", async () => {
  const db = openDb(":memory:", { starters: true });
  const { sealed, iv } = await seal({ number: "4242424242424242", cvc: "987", exp: "08/29", name: "" });
  db.addCard({ label: "Personal", brand: "visa", last4: "4242", exp: "08/29" }, sealed, iv);
  const bot = { id: "concierge", name: "Concierge", is_master: false, skills: ["browser", "payments"], auto_mode: true } as unknown as Bot;
  const cards: ShellCard[] = [];
  let n = 0;
  const run = (name: string, args: object) => runBrowserTool(bot, { id: `p${++n}`, name, arguments: JSON.stringify(args) }, 7, (c) => cards.push(c), () => {}, undefined, db);
  const page = (await run("browser_open", { url: server.url.href })).result;
  const ref = (text: string) => page.split("\n").find((l) => l.includes(text))?.match(/\[ref=(e\d+)\]/)?.[1];
  const args = { card: "visa-4242", amount: "₹1,250", merchant: "Shop", number_ref: ref('textbox "Card number"'), expiry_ref: ref('textbox "Expiry"'), cvc_ref: ref('textbox "CVC"'), pay_ref: ref("button") };
  expect((await run("browser_pay", { ...args, cvc_ref: undefined })).result).toContain("cvc_ref");

  const no = run("browser_pay", args);
  while (!approvals.list().length) await Bun.sleep(5);
  expect(approvals.list()[0]).toMatchObject({ kind: "payment", command: expect.stringContaining("Pay ₹1,250 to Shop") });
  approvals.answer(approvals.list()[0].id, false);
  expect((await no).result).toContain("did not approve");

  const yes = run("browser_pay", args);
  while (!approvals.list().length) await Bun.sleep(5);
  approvals.answer(approvals.list()[0].id, true);
  const r = (await yes).result;
  expect(r).toContain("Paid with 4242 exp 08/29");
  expect(r).not.toContain("4242424242424242");
  expect(r).toContain("•••• (hidden)"); // the number in its field, blanked
  expect(r).not.toMatch(/textbox[^\n]*: 987/);
  expect(cards.at(-1)).toMatchObject({ kind: "payment", status: "done" });
}, 60_000);

test("a bot without the Payments skill can't pay", async () => {
  const bot = { id: "mail", name: "Mail", is_master: false, skills: ["browser"], auto_mode: false } as unknown as Bot;
  const r = await runBrowserTool(bot, { id: "x", name: "browser_pay", arguments: JSON.stringify({ card: "visa-4242" }) }, 8, () => {}, () => {}, undefined, openDb(":memory:", { starters: true }));
  expect(r.result).toContain("needs the Payments skill");
});

test("browser_pay fills card fields that sit in another site's iframe (Stripe, Razorpay, Juspay)", async () => {
  // The card form comes from a different origin, like a payment provider's hosted fields.
  const fields = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`<title>card</title>
<label>Card number <input id="num"></label><label>Expiry <input id="exp"></label><label>CVC <input id="cvc"></label>
<button onclick="parent.postMessage('Paid with ' + document.querySelector('#num').value.slice(-4), '*')">Pay securely</button>`, { headers: { "content-type": "text/html" } }) });
  const shop = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`<title>Checkout</title><h1>Pay ₹499</h1>
<iframe src="${fields.url.href}" width=600 height=300></iframe><p id=out>Not paid</p>
<script>addEventListener('message', (e) => document.querySelector('#out').textContent = e.data)</script>`, { headers: { "content-type": "text/html" } }) });
  try {
    const db = openDb(":memory:", { starters: true });
    const { sealed, iv } = await seal({ number: "4242424242424242", cvc: "987", exp: "08/29", name: "" });
    db.addCard({ label: "Personal", brand: "visa", last4: "4242", exp: "08/29" }, sealed, iv);
    const bot = { id: "concierge", name: "Concierge", is_master: false, skills: ["browser", "payments"], auto_mode: true } as unknown as Bot;
    let n = 0;
    const run = (name: string, args: object) => runBrowserTool(bot, { id: `f${++n}`, name, arguments: JSON.stringify(args) }, 9, () => {}, () => {}, undefined, db);
    const page = (await run("browser_open", { url: shop.url.href })).result;
    const ref = (text: string) => page.split("\n").find((l) => l.includes(text))?.match(/\[ref=(f\d+e\d+|e\d+)\]/)?.[1];
    expect(ref('textbox "Card number"')).toMatch(/^f\d+e\d+$/); // refs inside a frame carry its number
    const yes = run("browser_pay", { card: "visa-4242", amount: "₹499", merchant: "Shop", number_ref: ref('textbox "Card number"'), expiry_ref: ref('textbox "Expiry"'), cvc_ref: ref('textbox "CVC"'), pay_ref: ref('button "Pay securely"') });
    while (!approvals.list().length) await Bun.sleep(5);
    approvals.answer(approvals.list()[0].id, true);
    const r = (await yes).result;
    expect(r).toContain("Paid with 4242");
    expect(r).not.toContain("4242424242424242");
    expect(r).not.toMatch(/textbox[^\n]*: 987/);
  } finally {
    shop.stop(true);
    fields.stop(true);
  }
}, 60_000);
