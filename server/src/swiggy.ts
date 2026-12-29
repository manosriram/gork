import type { Bot } from "./db";
import type { Tool, ToolCall } from "./types";
import { mcpPost, mcpReply } from "./mcp";
import { askApproval, type ShellCard } from "./shell";
import { events } from "./tasks";
import { secrets } from "./secrets";

// ---- Swiggy food ordering through Swiggy's own MCP server (https://mcp.swiggy.com/builders/).
// Sign-in is OAuth 2.1 with PKCE: the server registers itself, you sign in on Swiggy's page with your phone and an OTP,
// and Swiggy hands Gork a token for your account. Swiggy's server is stateless JSON-RPC over HTTPS, so no MCP SDK. ----

const BASE = "https://mcp.swiggy.com";
const SECRET = "swiggy";
// One sign-in covers both servers. Their tool names overlap (get_addresses, confirm_order…), so each gets its own prefix.
// `order` places a real order: it always waits for your OK, and a scheduled run can't do it.
// `orders` is where to look when a confirm fails, `ask` is the approval card's title.
const SERVERS = {
  swiggy_: { url: `${BASE}/food`, name: "Swiggy", order: "place_food_order", cart: "get_food_cart", orders: "get_food_orders", ask: "Place this Swiggy order" },
  instamart_: { url: `${BASE}/im`, name: "Instamart", order: "checkout", cart: "get_cart", orders: "get_orders", ask: "Place this Instamart order" },
  dineout_: { url: `${BASE}/dineout`, name: "Dineout", order: "book_table", cart: "", orders: "get_booking_status", ask: "Book this table" },
};
type Server = (typeof SERVERS)[keyof typeof SERVERS] & { prefix: string };
const serverFor = (tool: string): Server | undefined => {
  const e = Object.entries(SERVERS).find(([p]) => tool.startsWith(p));
  return e && { ...e[1], prefix: e[0] };
};
// You manage addresses in the Swiggy app; report_error only makes a mailto link; Gork can't show Swiggy's widgets.
const SKIP = new Set(["create_address", "delete_address", "report_error", "render_restaurants_dineout"]);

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

// Sign-ins in progress: state → PKCE verifier. ponytail: in memory, a server restart mid-sign-in means clicking Connect again.
const flows = new Map<string, { verifier: string; redirect: string; client_id: string; at: number }>();

/** Swiggy's sign-in page for the app to open. Swiggy sends the user back to `redirect` with a code. */
export async function startSwiggySignIn(redirect: string): Promise<string> {
  // Redirects must match exactly, and the port can differ, so register for each sign-in.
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
  tools.clear();
}

export async function disconnectSwiggy() {
  const s = await swiggyStore.get();
  if (s) await swiggyHttp.fetch(`${BASE}/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${s.access}` } }).catch(() => {});
  await swiggyStore.delete();
  tools.clear();
}

/** "connected", "attention" (Swiggy signed Gork out) or "off". */
export async function swiggyStatus(): Promise<"connected" | "attention" | "off"> {
  const s = await swiggyStore.get();
  return !s ? "off" : s.stale ? "attention" : "connected";
}

const signedOut = async (s: Saved) => {
  await swiggyStore.set({ ...s, stale: true });
  return new Error("Swiggy signed Gork out. The user needs to connect Swiggy again in Settings on Gork's web page.");
};

async function token(force = false): Promise<string> {
  const s = await swiggyStore.get();
  if (!s) throw new Error("Swiggy isn't connected. The user can connect it in Settings on Gork's web page.");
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

const ready = new Map<string, Promise<unknown>>();

async function rpc(url: string, method: string, params: object = {}, retried = false): Promise<any> {
  const r = await mcpPost(swiggyHttp.fetch, url, await token(), method, params);
  if (r.status === 419) throw await signedOut((await swiggyStore.get())!);
  if (r.status === 401 && !retried) return (await token(true), rpc(url, method, params, true));
  if (r.status === 429) throw new Error(`Swiggy is busy; try again in ${r.headers.get("retry-after") ?? "a minute"}`);
  // Swiggy's outage page: HTML, which mcpReply would read as an empty success.
  if (r.headers.get("content-type")?.includes("text/html")) throw new Error(`Swiggy isn't answering right now (${r.status}, an error page)`);
  const j = await mcpReply(r);
  if (j.error?.code === -32001 && !retried) return (await token(true), rpc(url, method, params, true));
  if (j.error) throw new Error(`Swiggy: ${j.error.message ?? j.error.code}`);
  return j.result;
}

// The handshake, once per MCP server each time Gork runs (a failed one is tried again next time).
const init = (url: string) => {
  if (!ready.has(url)) ready.set(url, rpc(url, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gork", version: "1" } }).catch((e) => (ready.delete(url), Promise.reject(e))));
  return ready.get(url)!;
};
const call = async (s: Server, name: string, args: object) => (await init(s.url), rpc(s.url, "tools/call", { name, arguments: args }));

// ---- Tools for bots with the swiggy skill ----

const tools = new Map<string, { at: number; list: Tool[] }>(); // per server
const down = new Map<string, string>(); // why a server's tools are missing, per server
const schemas = new Map<string, any>(); // input schema per prefixed tool, to send check_payment_status what it asks for

async function listTools(s: Server): Promise<Tool[]> {
  const had = tools.get(s.prefix);
  if (had && Date.now() - had.at < 60 * 60_000) return had.list;
  try {
    await init(s.url);
    const r = await rpc(s.url, "tools/list");
    const list: Tool[] = (r.tools ?? [])
      .filter((t: any) => !SKIP.has(t.name))
      .map((t: any) => (schemas.set(s.prefix + t.name, t.inputSchema), t))
      .map((t: any) => ({ type: "function", function: { name: s.prefix + t.name, description: String(t.description ?? "").slice(0, 1500), parameters: t.inputSchema ?? { type: "object", properties: {} } } }));
    tools.set(s.prefix, { at: Date.now(), list });
    down.delete(s.prefix);
    return list;
  } catch (e) {
    down.set(s.prefix, `${s.name}: ${(e as Error).message}`);
    console.error("swiggy tools:", down.get(s.prefix));
    return []; // one server being down doesn't take the other's tools away
  }
}

/** Swiggy's Food (swiggy_*), Instamart (instamart_*) and Dineout (dineout_*) tools, as Swiggy describes them. Empty when Swiggy isn't connected. */
export async function swiggyTools(): Promise<Tool[]> {
  if ((await swiggyStatus()) !== "connected") return [];
  return (await Promise.all(Object.keys(SERVERS).map((p) => listTools(serverFor(p)!)))).flat();
}

/** What to tell a bot with the swiggy skill about tools it's missing, so it doesn't say Swiggy was never connected. Call after swiggyTools. */
export async function swiggyProblem(): Promise<string | undefined> {
  const status = await swiggyStatus();
  if (status === "off") return "Swiggy isn't connected. Tell the user to connect it in Settings on Gork's web page.";
  if (status === "attention") return "Swiggy signed Gork out. Tell the user to connect Swiggy again in Settings on Gork's web page.";
  if (down.size) return `Swiggy is connected, but some of its tools couldn't be loaded just now (${[...down.values()].join("; ")}). If the request needs them, say that and suggest trying again later. Don't say Swiggy isn't connected.`;
}

export const isSwiggyTool = (name: string) => !!serverFor(name);

export const SWIGGY_GUIDE = `You order food on Swiggy with the swiggy_* tools, not the browser.
Usual order: swiggy_get_addresses (the default or Home address, ask only if that's unclear) → swiggy_search_menu (or swiggy_search_restaurants, open ones only) → swiggy_update_food_cart → swiggy_get_food_cart → swiggy_place_food_order → swiggy_track_food_order.
A price limit like "under 150" means the cart's to_pay (what the user pays, fees included). If fees push it over, say so and offer the next option.
To reorder, swiggy_get_food_orders (it needs an addressId) has reorderMeta.orderItems in each order's actions: put those items in the cart, and say if any is gone or the price changed.
A cart holds one restaurant: adding from another replaces it, so check swiggy_get_food_cart first.
Pay with paymentMethod "Cash" (pay on delivery, or in the Swiggy app before it arrives) unless the user asks for UPI. For UPI, check swiggy_get_payment_options and pass paymentMethod "UPI" (plus intentApp or generateUPIQR only when Swiggy's cart or options say to). Gork then shows the user the payment, waits for it and confirms the order, so don't call swiggy_check_payment_status or swiggy_confirm_order yourself.
Calling swiggy_place_food_order asks the user to approve the order itself, so don't also ask in chat. Never call it twice: after an error or timeout, check swiggy_get_food_orders with activeOnly first.
To cancel, the user does it in the Swiggy app.

Groceries and daily needs (milk, eggs, vegetables, household items) come from Instamart with the instamart_* tools, not swiggy_*.
Usual order: instamart_get_addresses → instamart_search_products (or instamart_your_go_to_items for "the usual") → instamart_update_cart → instamart_get_cart → instamart_checkout → instamart_track_order.
instamart_update_cart sets the whole cart (spinId, skuId, quantity per item): include what's already in it, or it's removed. Say if Instamart dropped or capped any item.
Payment works the same way as food: "Cash" unless the user asks for UPI, and instamart_checkout asks the user to approve it, so don't ask in chat, never call it twice, and don't call instamart_check_payment_status or instamart_confirm_order yourself. After an error, check instamart_get_orders first.
To cancel an Instamart order, the user calls Swiggy customer care.

Table bookings at restaurants use Dineout with the dineout_* tools. They need latitude and longitude: use the user's address from swiggy_get_addresses, or the area they name.
Usual booking: dineout_search_restaurants_dineout → dineout_get_restaurant_details → dineout_get_available_slots (for the date) → dineout_book_table with the slot's slotId, itemId and reservationTime, and guestCount.
Pick a free slot (isFree) unless the user wants a deal. A paid deal (bookingPrice above 0) is a cover charge paid by UPI, never cash: dineout_create_cart with cartType "DEAL_TICKET_PURCHASE" first, then dineout_get_payment_options, then dineout_book_table with paymentMethod "UPI" and the cartKey (plus intentApp or generateUPIQR only when the options say to).
Make sure the date, time and party size are what the user asked for. dineout_book_table asks the user to approve it, so don't also ask in chat, and never call it twice: after an error, check dineout_get_booking_status with the orderId.
To cancel a booking, the user does it in the Swiggy Dineout app or calls customer care at 080-67466729.`;

const rupees = (n: unknown) => (typeof n === "number" ? `₹${n}` : String(n ?? "?"));
/** The first number under a key matching `re`, anywhere in `o`: Food and Instamart carts name the total differently. */
const find = (o: any, re: RegExp): number | undefined => {
  if (!o || typeof o !== "object") return;
  for (const [k, v] of Object.entries(o)) if (typeof v === "number" && re.test(k)) return v;
  for (const v of Object.values(o)) {
    const n = find(v, re);
    if (n !== undefined) return n;
  }
};

/** What the approval card says: shop, items, total, address and payment, from the live cart. */
async function orderSummary(s: Server, args: any): Promise<string> {
  if (!s.cart) return bookingSummary(s, args);
  const addressId = args.addressId ?? args.selectedAddressId;
  const cart = (await call(s, s.cart, { addressId }).catch(() => null))?.structuredContent;
  const c = cart?.data?.data ?? cart?.data ?? cart;
  const addresses = (await call(s, "get_addresses", {}).catch(() => null))?.structuredContent;
  const addr = (addresses?.addresses ?? addresses?.data?.addresses ?? []).find((a: any) => String(a.id ?? a.addressId) === String(addressId));
  const items = (c?.items ?? c?.cartItems ?? []).map((i: any) => `${i.quantity}× ${i.name ?? i.itemName ?? i.displayName}`).join(", ");
  return [
    `${c?.restaurant?.name ? `Order from ${c.restaurant.name}` : `${s.name} order`}: ${items || "(couldn't read the cart)"}`,
    `Total: ${rupees(find(c, /^to_?pay$/i) ?? find(c, /total/i))}`,
    `Deliver to: ${addr ? (addr.annotation ?? addr.label ?? "") + " " + (addr.address ?? addr.addressLine ?? "") : addressId}`.trim(),
    `Pay: ${args.paymentMethod === "Cash" || !args.paymentMethod ? "on delivery (or in the Swiggy app)" : args.paymentMethod === "UPI" ? "now, by UPI" : args.paymentMethod}`,
  ].join("\n");
}

/** What the approval card says for a Dineout booking: restaurant, time, guests and what it costs. */
async function bookingSummary(s: Server, args: any): Promise<string> {
  const r = (await call(s, "get_restaurant_details", { restaurantId: args.restaurantId, latitude: args.latitude, longitude: args.longitude }).catch(() => null))?.structuredContent;
  const d = r?.data?.data ?? r?.data ?? r;
  const t = Number(args.reservationTime);
  const when = t ? new Date(t < 1e12 ? t * 1000 : t).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : String(args.reservationTime ?? "?");
  return [
    `Table at ${d?.name ?? d?.restaurant?.name ?? d?.restaurantName ?? args.restaurantId}`,
    `When: ${when}`,
    `Guests: ${args.guestCount ?? "?"}`,
    `Pay: ${args.paymentMethod === "UPI" ? "the cover charge now, by UPI" : "nothing now (free booking)"}`,
  ].join("\n");
}

// ---- UPI: the order waits as PENDING_PAYMENT until the user pays in a UPI app; the server checks, then confirms it ----

/** Every value under a key with "status" in its name, upper case: Swiggy's payment replies vary in shape. */
const statuses = (o: any): string =>
  !o || typeof o !== "object" ? "" : Object.entries(o).map(([k, v]) => (typeof v === "string" && /status/i.test(k) ? v.toUpperCase() + " " : statuses(v))).join("");
/** Only the arguments a tool asks for, taken from the placed order (orderId, paasId, transactionId…). */
const argsFor = (tool: string, from: any) => {
  const keys = Object.keys(schemas.get(tool)?.properties ?? { orderId: 1, paasId: 1, transactionId: 1 });
  return Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
};

/** Shows the UPI payment, checks until it's paid (or the time Swiggy gives runs out), then confirms the order. */
async function payByUpi(s: Server, placed: any, id: string, conversationId: number, card: (c: ShellCard) => void, signal?: AbortSignal): Promise<string> {
  const url = String(placed.upiIntentUrl ?? placed.bridgeUrl ?? "");
  if (!url) return `Error: Swiggy didn't send a UPI link. ${JSON.stringify(placed).slice(0, 2000)}`;
  const amount = rupees(placed.totalAmount);
  const c: ShellCard = { id, kind: "payment", reason: `Pay ${amount} by UPI`, command: "Scan the QR with any UPI app, or tap the notification on your phone. The order is placed once it's paid.", status: "running", pay_url: url };
  card(c);
  events.emit({ type: "upi_pay", id, url, amount, conversation_id: conversationId });
  const every = Math.min(Math.max(Number(placed.pollingIntervalInMs) || 4000, 2000), 15_000);
  const until = Date.now() + Math.min(Number(placed.maxTimeToPollForInMs) || 10 * 60_000, 15 * 60_000);
  try {
    while (Date.now() < until) {
      if (signal?.aborted) return (card({ ...c, status: "stopped", pay_url: undefined }), "Stopped. If you already paid, Swiggy refunds it or places the order; check the Swiggy app.");
      await Bun.sleep(every);
      const st = statuses((await call(s, "check_payment_status", argsFor(s.prefix + "check_payment_status", placed)).catch(() => null))?.structuredContent);
      if (/FAIL|EXPIRE|CANCEL|DECLINE/.test(st)) return (card({ ...c, status: "done", output: "Payment failed. Order not placed.", pay_url: undefined }), "Error: the UPI payment failed, so the order wasn't placed.");
      if (/SUCCESS|PAID|COMPLETE/.test(st)) {
        const r = await call(s, "confirm_order", argsFor(s.prefix + "confirm_order", placed)).catch((e) => ({ isError: true, content: [{ type: "text", text: (e as Error).message }] }));
        const text = (r?.content ?? []).map((x: any) => x.text ?? "").join("\n");
        card({ ...c, status: "done", output: "Paid. Order placed.", pay_url: undefined });
        // A failed confirm after a good payment usually means Swiggy already confirmed it.
        return `Paid by UPI. ${r?.isError ? "Swiggy may have confirmed it already: check ${s.prefix + s.orders}." : "Order confirmed."}\n${text}\n${JSON.stringify(r?.structuredContent ?? placed).slice(0, 4000)}`;
      }
    }
    card({ ...c, status: "done", output: "No payment received. Order not placed.", pay_url: undefined });
    return "Error: no UPI payment came through in time, so the order wasn't placed.";
  } finally {
    events.emit({ type: "upi_done", id });
  }
}

/** Runs a swiggy_* or instamart_* tool. Placing an order waits for the user's OK every time, Auto mode or not, and a scheduled run can't place one. */
export async function runSwiggyTool(bot: Bot, c: ToolCall, conversationId: number, card: (c: ShellCard) => void, scheduled: boolean, signal?: AbortSignal): Promise<{ result: string; card?: ShellCard }> {
  const s = serverFor(c.name)!;
  const name = c.name.slice(s.prefix.length);
  let args: any;
  try {
    args = JSON.parse(c.arguments || "{}");
  } catch {
    return { result: "Error: arguments aren't valid JSON" };
  }
  let shown: ShellCard | undefined;
  if (name === s.order) {
    if (scheduled) return { result: `Error: a scheduled run can't place an order or a booking. It's ready: tell the user to ask for it in chat (${s.ask}).` };
    shown = { id: c.id, command: await orderSummary(s, args), reason: s.ask, kind: "payment", status: "pending" };
    if (!(await askApproval(bot, shown, conversationId, card))) return { result: "The user did not approve the order, so it wasn't placed.", card: { ...shown, status: "denied" } };
  }
  const r = await call(s, name, args);
  const placed = r?.structuredContent?.data ?? r?.structuredContent;
  if (name === s.order && /PENDING/.test(String(placed?.status ?? placed?.normalizedStatus ?? "").toUpperCase())) {
    let last: ShellCard | undefined; // the payment card as it ended, kept with the reply
    const result = await payByUpi(s, placed, `${c.id}:upi`, conversationId, (x) => card((last = x)), signal);
    return { result, card: last };
  }
  const text = (r?.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n");
  // The model needs the ids (addressId, menu_item_id…), which are in the structured part.
  const data = r?.structuredContent ? JSON.stringify(r.structuredContent) : "";
  const out = [text, data].filter(Boolean).join("\n\n").slice(0, 16_000) || "Done.";
  return { result: r?.isError ? `Error: ${out}` : out, card: shown };
}
