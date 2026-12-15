import type { Card, Db } from "./db";
import { secrets } from "./secrets";

// ---- Payments vault (M7) ----
// A card's number, CVC, expiry and name are sealed with AES-256-GCM. The key is a random 256-bit secret in the
// keychain (macOS) or the 0600 secrets file (Linux), never in the database. Bots only ever see a handle like
// "visa-4242"; the card is opened only inside browser_pay, after the user says yes, and typed straight into the page.

export type CardSecret = { number: string; cvc: string; exp: string; name: string };

let cached: CryptoKey | undefined;
async function vaultKey(): Promise<CryptoKey> {
  if (cached) return cached;
  let raw = await secrets.get("card-vault-key");
  if (!raw) {
    raw = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    await secrets.set("card-vault-key", raw);
  }
  return (cached = await crypto.subtle.importKey("raw", Buffer.from(raw, "base64"), "AES-GCM", false, ["encrypt", "decrypt"]));
}

export async function seal(s: CardSecret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await vaultKey(), new TextEncoder().encode(JSON.stringify(s))));
  return { sealed, iv };
}

export async function openCard(db: Db, id: number): Promise<CardSecret | null> {
  const row = db.sealedCard(id);
  if (!row) return null;
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, await vaultKey(), row.sealed);
  return JSON.parse(new TextDecoder().decode(plain));
}

export const handle = (c: Card) => `${c.brand}-${c.last4}`;
export const cardByHandle = (db: Db, h: string) => db.cards().find((c) => handle(c) === h.trim().toLowerCase() || String(c.id) === h.trim());

const luhn = (n: string) => {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
};

export function brandOf(n: string) {
  if (/^4/.test(n)) return "visa";
  if (/^(5[1-5]|2[2-7])/.test(n)) return "mastercard";
  if (/^3[47]/.test(n)) return "amex";
  if (/^(60|65|81|82|508)/.test(n)) return "rupay";
  if (/^6/.test(n)) return "discover";
  return "card";
}

/** Checks a new card from the app. Returns an error, or the card to save and its secret. */
export function validateCard(body: any, now = new Date()): string | { card: Omit<Card, "id">; secret: CardSecret } {
  const number = String(body?.number ?? "").replace(/[\s-]/g, "");
  const cvc = String(body?.cvc ?? "").trim();
  const name = String(body?.name ?? "").trim();
  const m = String(body?.exp ?? "").trim().match(/^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/);
  if (!/^\d{12,19}$/.test(number) || !luhn(number)) return "That card number doesn't look right";
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return "Expiry should look like 08/29";
  const month = Number(m[1]), year = Number(m[2].length === 2 ? `20${m[2]}` : m[2]);
  if (year * 12 + month < now.getFullYear() * 12 + now.getMonth() + 1) return "That card has expired";
  if (!/^\d{3,4}$/.test(cvc)) return "The security code is 3 or 4 digits";
  if (name.length > 80) return "Name is too long";
  const exp = `${String(month).padStart(2, "0")}/${String(year).slice(2)}`;
  const brand = brandOf(number);
  const label = String(body?.label ?? "").trim().slice(0, 40) || `${brand[0].toUpperCase()}${brand.slice(1)}`;
  return { card: { label, brand, last4: number.slice(-4), exp }, secret: { number, cvc, exp, name } };
}

export const hasPayments = (bot: { is_master: number | boolean; skills: string[] }) => !!bot.is_master || bot.skills.includes("payments");

export const paymentGuide = (db: Db) => {
  const cards = db.cards();
  return `You can pay on web pages with browser_pay. It always asks the user first, then types the card into the page and clicks the pay button for you. You never see card numbers.
Cards: ${cards.length ? cards.map((c) => `${handle(c)} (${c.label}, expires ${c.exp})`).join("; ") : "none saved yet. If a payment is needed, tell the user to add a card in Gork › Integrations › Payment cards on the Mac (Settings › Cards on Android)."}
Go to the payment form first, read it, then call browser_pay with the refs of its fields and the pay button. If the bank then asks for a code (OTP), use phone_otp if you have it, else browser_ask_user.`;
};
