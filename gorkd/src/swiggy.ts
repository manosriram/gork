import type { Bot } from "./db";
import type { Tool, ToolCall } from "./llm";
import { askApproval, type ShellCard } from "./shell";
import { secrets } from "./secrets";

// ---- Swiggy food ordering through Swiggy's own MCP server (https://mcp.swiggy.com/builders/).
// Sign-in is OAuth 2.1 with PKCE: gorkd registers itself, you sign in on Swiggy's page with your phone and an OTP,
// and Swiggy hands gorkd a token for your account. The server is stateless JSON-RPC over HTTPS, so no MCP SDK. ----

const BASE = "https://mcp.swiggy.com";
const FOOD = `${BASE}/food`;
const SECRET = "swiggy";
const PREFIX = "swiggy_";
// You manage addresses in the Swiggy app; report_error only makes a mailto link.
const SKIP = new Set(["create_address", "delete_address", "report_error"]);
// Places a real order: always waits for your OK, and a scheduled run can't do it.
const ORDER = "place_food_order";

type Saved = { client_id: string; access: string; refresh: string; until: number; stale?: boolean };

/** Secrets and HTTP; swapped for fakes in tests. */
export const swiggyStore = {
  // Never the real token under bun test: a test would order with your account (the Swiggy tests swap this in).
  get: async (): Promise<Saved | null> => (process.env.NODE_ENV === "test" ? null : JSON.parse((await secrets.get(SECRET).catch(() => null)) ?? "null")),
  set: (s: Saved) => secrets.set(SECRET, JSON.stringify(s)),
  delete: () => secrets.delete(SECRET).catch(() => false),
};
export const swiggyHttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }) };

const b64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString("base64url");
const post = async (path: string, body: object) => {
  const r = await swiggyHttp.fetch(BASE + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) throw new Error(j.error_description ?? j.error ?? `Swiggy said ${r.status}`);
  return j;
};

// ---- Sign-in ----

// Sign-ins in progress: state → PKCE verifier. ponytail: in memory, a gorkd restart mid-sign-in means clicking Connect again.
const flows = new Map<string, { verifier: string; redirect: string; client_id: string; at: number }>();

/** Swiggy's sign-in page for the app to open. Swiggy sends the user back to `redirect` with a code. */
export async function startSwiggySignIn(redirect: string): Promise<string> {
  // Redirects must match exactly, and the Mac app's port changes each time, so register for each sign-in.
  const reg = await post("/auth/register", { client_name: "Gork", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
  if (!reg.client_id) throw new Error("Swiggy didn't register Gork");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  for (const [k, f] of flows) if (Date.now() - f.at > 15 * 60_000) flows.delete(k);
  flows.set(state, { verifier, redirect, client_id: reg.client_id, at: Date.now() });
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state, scope: "mcp:tools" });
  return `${BASE}/auth/authorize?${q}`;
}

/** Finishes a sign-in from Swiggy's redirect and saves the tokens. */
export async function finishSwiggySignIn(state: string, code: string): Promise<void> {
  const flow = flows.get(state);
  if (!flow) throw new Error("This sign-in link expired. Click Connect Swiggy again.");
  flows.delete(state);
  const t = await post("/auth/token", { grant_type: "authorization_code", code, code_verifier: flow.verifier, redirect_uri: flow.redirect, client_id: flow.client_id });
  if (!t.access_token || !t.refresh_token) throw new Error("Swiggy didn't return a token");
  await swiggyStore.set({ client_id: flow.client_id, access: t.access_token, refresh: t.refresh_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 });
  tools = undefined;
}

export async function disconnectSwiggy() {
  const s = await swiggyStore.get();
  if (s) await swiggyHttp.fetch(`${BASE}/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${s.access}` } }).catch(() => {});
  await swiggyStore.delete();
  tools = undefined;
}

/** "connected", "attention" (Swiggy signed Gork out) or "off". */
export async function swiggyStatus(): Promise<"connected" | "attention" | "off"> {
  const s = await swiggyStore.get();
  return !s ? "off" : s.stale ? "attention" : "connected";
}

const signedOut = async (s: Saved) => {
  await swiggyStore.set({ ...s, stale: true });
  return new Error("Swiggy signed Gork out. The user needs to connect Swiggy again in Integrations on the Mac.");
};

async function token(force = false): Promise<string> {
  const s = await swiggyStore.get();
  if (!s) throw new Error("Swiggy isn't connected. The user can connect it in Integrations on the Mac.");
  if (s.stale) throw await signedOut(s);
  if (!force && s.until > Date.now()) return s.access;
  let t: any;
  try {
    t = await post("/auth/token", { grant_type: "refresh_token", refresh_token: s.refresh, client_id: s.client_id });
  } catch {
    throw await signedOut(s);
  }
  // The refresh token changes on every use, so save the new one before anything else.
  await swiggyStore.set({ ...s, access: t.access_token, refresh: t.refresh_token ?? s.refresh, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 - 60_000 });
  return t.access_token;
}

// ---- MCP over HTTP (stateless JSON-RPC) ----

let id = 0;
let ready: Promise<unknown> | undefined;

async function rpc(method: string, params: object = {}, retried = false): Promise<any> {
  const r = await swiggyHttp.fetch(FOOD, {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  if (r.status === 419) throw await signedOut((await swiggyStore.get())!);
  if (r.status === 401 && !retried) return (await token(true), rpc(method, params, true));
  if (r.status === 429) throw new Error(`Swiggy is busy; try again in ${r.headers.get("retry-after") ?? "a minute"}`);
  const text = await r.text();
  // Plain JSON normally; an SSE reply carries it on a data: line.
  const body = text.trimStart().startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? "{}");
  const j = JSON.parse(body);
  if (j.error?.code === -32001 && !retried) return (await token(true), rpc(method, params, true));
  if (j.error) throw new Error(`Swiggy: ${j.error.message ?? j.error.code}`);
  return j.result;
}

// The handshake, once per gorkd run (a failed one is tried again next time).
const init = () => (ready ??= rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gork", version: "1" } }).catch((e) => ((ready = undefined), Promise.reject(e))));
const call = async (name: string, args: object) => (await init(), rpc("tools/call", { name, arguments: args }));

// ---- Tools for bots with the food skill ----

let tools: { at: number; list: Tool[] } | undefined;

/** Swiggy's Food tools, as Swiggy describes them, named swiggy_*. Empty when Swiggy isn't connected or can't be reached. */
export async function swiggyTools(): Promise<Tool[]> {
  if ((await swiggyStatus()) !== "connected") return [];
  if (tools && Date.now() - tools.at < 60 * 60_000) return tools.list;
  try {
    await init();
    const r = await rpc("tools/list");
    const list: Tool[] = (r.tools ?? [])
      .filter((t: any) => !SKIP.has(t.name))
      .map((t: any) => ({ type: "function", function: { name: PREFIX + t.name, description: String(t.description ?? "").slice(0, 1500), parameters: t.inputSchema ?? { type: "object", properties: {} } } }));
    tools = { at: Date.now(), list };
    return list;
  } catch {
    return [];
  }
}

export const isSwiggyTool = (name: string) => name.startsWith(PREFIX);

export const SWIGGY_GUIDE = `You order food on Swiggy with the swiggy_* tools, not the browser.
Usual order: swiggy_get_addresses (the default or Home address, ask only if that's unclear) → swiggy_search_menu (or swiggy_search_restaurants, open ones only) → swiggy_update_food_cart → swiggy_get_food_cart → swiggy_place_food_order → swiggy_track_food_order.
A price limit like "under 150" means the cart's to_pay (what the user pays, fees included). If fees push it over, say so and offer the next option.
To reorder, swiggy_get_food_orders (it needs an addressId) has reorderMeta.orderItems in each order's actions: put those items in the cart, and say if any is gone or the price changed.
A cart holds one restaurant: adding from another replaces it, so check swiggy_get_food_cart first.
Pay with paymentMethod "Cash" (pay on delivery, or in the Swiggy app before it arrives) unless the user asks for UPI. With UPI the order isn't placed until swiggy_check_payment_status says it's paid; then call swiggy_confirm_order.
Calling swiggy_place_food_order asks the user to approve the order itself, so don't also ask in chat. Never call it twice: after an error or timeout, check swiggy_get_food_orders with activeOnly first.
To cancel, the user does it in the Swiggy app.`;

const rupees = (n: unknown) => (typeof n === "number" ? `₹${n}` : String(n ?? "?"));

/** What the approval card says: restaurant, items, total, address and payment, from the live cart. */
async function orderSummary(args: any): Promise<string> {
  const cart = (await call("get_food_cart", { addressId: args.addressId }).catch(() => null))?.structuredContent;
  const c = cart?.data?.data ?? cart?.data ?? cart;
  const addresses = (await call("get_addresses", {}).catch(() => null))?.structuredContent;
  const addr = (addresses?.addresses ?? addresses?.data?.addresses ?? []).find((a: any) => String(a.id ?? a.addressId) === String(args.addressId));
  const items = (c?.items ?? []).map((i: any) => `${i.quantity}× ${i.name}`).join(", ");
  return [
    `Order from ${c?.restaurant?.name ?? "Swiggy"}: ${items || "(couldn't read the cart)"}`,
    `Total: ${rupees(c?.pricing?.to_pay)}`,
    `Deliver to: ${addr ? (addr.annotation ?? addr.label ?? "") + " " + (addr.address ?? addr.addressLine ?? "") : args.addressId}`.trim(),
    `Pay: ${args.paymentMethod === "Cash" || !args.paymentMethod ? "on delivery (or in the Swiggy app)" : args.paymentMethod}`,
  ].join("\n");
}

/** Runs a swiggy_* tool. Placing an order waits for the user's OK every time, Auto mode or not, and a scheduled run can't place one. */
export async function runSwiggyTool(bot: Bot, c: ToolCall, conversationId: number, card: (c: ShellCard) => void, scheduled: boolean): Promise<{ result: string; card?: ShellCard }> {
  const name = c.name.slice(PREFIX.length);
  let args: any;
  try {
    args = JSON.parse(c.arguments || "{}");
  } catch {
    return { result: "Error: arguments aren't valid JSON" };
  }
  let shown: ShellCard | undefined;
  if (name === ORDER) {
    if (scheduled) return { result: "Error: a scheduled run can't place an order. The cart is ready: tell the user to say \"place my Swiggy order\" in chat." };
    shown = { command: await orderSummary(args), reason: "Place this Swiggy order", kind: "payment" };
    if (!(await askApproval(bot, shown, conversationId, card))) return { result: "The user did not approve the order, so it wasn't placed.", card: { ...shown, status: "denied" } };
  }
  const r = await call(name, args);
  const text = (r?.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n");
  // The model needs the ids (addressId, menu_item_id…), which are in the structured part.
  const data = r?.structuredContent ? JSON.stringify(r.structuredContent) : "";
  const out = [text, data].filter(Boolean).join("\n\n").slice(0, 16_000) || "Done.";
  return { result: r?.isError ? `Error: ${out}` : out, card: shown };
}
