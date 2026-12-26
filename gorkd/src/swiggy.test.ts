import { afterEach, beforeEach, expect, test } from "bun:test";
import { openDb, type Bot } from "./db";
import { approvals } from "./shell";
import { disconnectSwiggy, finishSwiggySignIn, runSwiggyTool, startSwiggySignIn, swiggyHttp, swiggyProblem, swiggyStatus, swiggyStore, swiggyTools } from "./swiggy";

// A fake Swiggy: the OAuth endpoints and the Food MCP server.
const real = { ...swiggyHttp }, realStore = { ...swiggyStore };
let saved: any;
let calls: { name: string; args: any; auth: string }[];
let expired: boolean;
let paid: boolean;

beforeEach(async () => {
  saved = null;
  calls = [];
  expired = false;
  paid = true;
  Object.assign(swiggyStore, { get: async () => saved, set: async (s: any) => void (saved = s), delete: async () => ((saved = null), true) });
  Object.assign(swiggyHttp, {
    fetch: async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      const auth = String((init.headers as any)?.authorization ?? "");
      const path = new URL(url).pathname;
      if (path === "/auth/register") return Response.json({ client_id: "cid-1" });
      if (path === "/auth/token")
        return body.grant_type === "authorization_code"
          ? Response.json({ access_token: "at-" + body.code, refresh_token: "rt-1", expires_in: 432000 })
          : Response.json({ access_token: "at-fresh", refresh_token: "rt-2", expires_in: 432000 });
      if (path === "/auth/logout") return new Response(null, { status: 200 });
      if (path === "/food") {
        if (expired && auth !== "Bearer at-fresh") return new Response(null, { status: 401 });
        const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
        if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
        if (body.method === "tools/list")
          return reply({ tools: ["search_menu", "place_food_order", "create_address", "report_error", "get_food_cart"].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })).concat([{ name: "check_payment_status", description: "", inputSchema: { type: "object", properties: { orderId: {}, paasId: {} } } }, { name: "confirm_order", description: "", inputSchema: { type: "object", properties: { orderId: {} } } }]) });
        const { name, arguments: args } = body.params;
        calls.push({ name, args, auth });
        if (name === "get_food_cart") return reply({ content: [{ type: "text", text: "cart" }], structuredContent: { data: { data: { restaurant: { name: "Juice Junction" }, items: [{ name: "Mosambi Juice", quantity: 1 }], pricing: { to_pay: 129 } } } } });
        if (name === "get_addresses") return reply({ content: [], structuredContent: { addresses: [{ id: "a1", annotation: "Home", address: "12 MG Road" }] } });
        if (name === "place_food_order" && args.paymentMethod === "UPI")
          return reply({ content: [{ type: "text", text: "Pay to place" }], structuredContent: { orderId: "o2", paasId: "p2", status: "PENDING_PAYMENT", upiIntentUrl: "upi://pay?pa=swiggy@x&am=129", totalAmount: 129, pollingIntervalInMs: 10 } });
        if (name === "check_payment_status") return reply({ content: [], structuredContent: { paymentStatus: paid ? "SUCCESS" : "PENDING" } });
        if (name === "confirm_order") return reply({ content: [{ type: "text", text: "Order confirmed" }], structuredContent: { orderId: args.orderId, status: "CONFIRMED" } });
        if (name === "place_food_order") return reply({ content: [{ type: "text", text: "Order placed" }], structuredContent: { orderId: "o1", status: "CONFIRMED" } });
        return reply({ content: [{ type: "text", text: name + " ok" }], structuredContent: { items: [{ menu_item_id: "m1", price: 120 }] } });
      }
      if (path === "/im") {
        const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
        if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
        if (body.method === "tools/list") return reply({ tools: ["search_products", "update_cart", "get_cart", "checkout", "get_addresses", "delete_address"].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })) });
        const { name, arguments: args } = body.params;
        calls.push({ name: "im:" + name, args, auth });
        if (name === "get_cart") return reply({ content: [], structuredContent: { data: { items: [{ itemName: "Amul Milk 500ml", quantity: 2 }], bill: { toPay: 64 } } } });
        if (name === "get_addresses") return reply({ content: [], structuredContent: { data: { addresses: [{ id: "a1", annotation: "Home", address: "12 MG Road" }] } } });
        if (name === "checkout") return reply({ content: [{ type: "text", text: "Instamart order placed successfully" }], structuredContent: { data: { orderId: "im1", status: "CONFIRMED" } } });
        return reply({ content: [{ type: "text", text: "im " + name + " ok" }] });
      }
      if (path === "/dineout") {
        const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
        if (body.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
        if (body.method === "tools/list") return reply({ tools: ["search_restaurants_dineout", "render_restaurants_dineout", "book_table"].map((name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } })) });
        const { name, arguments: args } = body.params;
        calls.push({ name: "do:" + name, args, auth });
        if (name === "get_restaurant_details") return reply({ content: [], structuredContent: { data: { name: "Toit" } } });
        if (name === "book_table") return reply({ content: [{ type: "text", text: "Table booked" }], structuredContent: { data: { orderId: "d1", status: "CONFIRMED" } } });
        return reply({ content: [{ type: "text", text: "do " + name + " ok" }] });
      }
      return new Response("not faked", { status: 500 });
    },
  });
  // Sign in once for every test.
  const url = new URL(await startSwiggySignIn("http://localhost:5555/swiggy"));
  await finishSwiggySignIn(url.searchParams.get("state")!, "code1");
});

afterEach(() => {
  Object.assign(swiggyHttp, real);
  Object.assign(swiggyStore, realStore);
});

const bot = (): Bot => openDb(":memory:").bot("gork")!;
const call = (name: string, args: object = {}) => ({ id: "c1", name, arguments: JSON.stringify(args) });

test("sign-in saves the tokens, and the tools leave out address changes and report_error", async () => {
  expect(saved).toMatchObject({ client_id: "cid-1", access: "at-code1", refresh: "rt-1" });
  expect(await swiggyStatus()).toBe("connected");
  const names = (await swiggyTools()).map((t) => t.function.name);
  expect(names).toEqual(["swiggy_search_menu", "swiggy_place_food_order", "swiggy_get_food_cart", "swiggy_check_payment_status", "swiggy_confirm_order", "instamart_search_products", "instamart_update_cart", "instamart_get_cart", "instamart_checkout", "instamart_get_addresses", "dineout_search_restaurants_dineout", "dineout_book_table"]);
  await expect(finishSwiggySignIn("old-state", "x")).rejects.toThrow("expired");
});

test("a tool call returns the text and the ids", async () => {
  const r = await runSwiggyTool(bot(), call("swiggy_search_menu", { query: "mosambi juice" }), 1, () => {}, false);
  expect(calls[0]).toMatchObject({ name: "search_menu", args: { query: "mosambi juice" } });
  expect(r.result).toContain("search_menu ok");
  expect(r.result).toContain('"menu_item_id":"m1"');
});

test("an expired token is refreshed once, and the new refresh token is kept", async () => {
  expired = true;
  await runSwiggyTool(bot(), call("swiggy_search_menu", { query: "dosa" }), 1, () => {}, false);
  expect(calls.at(-1)?.auth).toBe("Bearer at-fresh");
  expect(saved.refresh).toBe("rt-2");
});

test("placing an order waits for the user's OK and shows the cart", async () => {
  const b = { ...bot(), auto_mode: true }; // Auto mode doesn't skip it
  const pending = runSwiggyTool(b, call("swiggy_place_food_order", { addressId: "a1", paymentMethod: "Cash" }), 7, () => {}, false);
  while (!approvals.list().some((a) => a.conversation_id === 7)) await Bun.sleep(5);
  const a = approvals.list().find((a) => a.conversation_id === 7)!;
  expect(a.kind).toBe("payment");
  expect(a.command).toContain("Juice Junction: 1× Mosambi Juice");
  expect(a.command).toContain("₹129");
  expect(a.command).toContain("Home 12 MG Road");
  approvals.answer(a.id, true);
  expect((await pending).result).toContain("Order placed");
  expect(calls.some((c) => c.name === "place_food_order")).toBe(true);
});

test("a no doesn't place the order, and a scheduled run can't place one", async () => {
  const pending = runSwiggyTool(bot(), call("swiggy_place_food_order", { addressId: "a1" }), 8, () => {}, false);
  while (!approvals.list().some((a) => a.conversation_id === 8)) await Bun.sleep(5);
  approvals.answer(approvals.list().find((a) => a.conversation_id === 8)!.id, false);
  expect((await pending).result).toContain("did not approve");
  const r = await runSwiggyTool(bot(), call("swiggy_place_food_order", { addressId: "a1" }), 9, () => {}, true);
  expect(r.result).toContain("scheduled run can't place an order");
  expect(calls.some((c) => c.name === "place_food_order")).toBe(false);
});

test("disconnecting removes the tokens and the tools", async () => {
  await disconnectSwiggy();
  expect(await swiggyStatus()).toBe("off");
  expect(await swiggyTools()).toEqual([]);
});

test("a UPI order shows the payment, waits until it's paid, then confirms it", async () => {
  await swiggyTools(); // Swiggy's schemas: what check_payment_status and confirm_order take
  const shown: any[] = [];
  const pending = runSwiggyTool(bot(), call("swiggy_place_food_order", { addressId: "a1", paymentMethod: "UPI" }), 11, (c) => shown.push(c), false);
  while (!approvals.list().some((a) => a.conversation_id === 11)) await Bun.sleep(5);
  const a = approvals.list().find((a) => a.conversation_id === 11)!;
  expect(a.command).toContain("Pay: now, by UPI");
  approvals.answer(a.id, true);
  const r = await pending;
  expect(shown.some((c) => c.pay_url === "upi://pay?pa=swiggy@x&am=129" && c.status === "running")).toBe(true);
  expect(calls.find((c) => c.name === "check_payment_status")?.args).toEqual({ orderId: "o2", paasId: "p2" });
  expect(calls.find((c) => c.name === "confirm_order")?.args).toEqual({ orderId: "o2" });
  expect(r.result).toContain("Paid by UPI");
  expect(r.card).toMatchObject({ status: "done", output: "Paid. Order placed." });
}, 10_000);

test("a UPI payment that fails doesn't confirm the order", async () => {
  await swiggyTools();
  paid = false;
  const fail = swiggyHttp.fetch;
  Object.assign(swiggyHttp, { fetch: async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (body?.params?.name === "check_payment_status") return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { paymentStatus: "FAILED" } } });
    return fail(url, init);
  } });
  const pending = runSwiggyTool(bot(), call("swiggy_place_food_order", { addressId: "a1", paymentMethod: "UPI" }), 12, () => {}, false);
  while (!approvals.list().some((a) => a.conversation_id === 12)) await Bun.sleep(5);
  approvals.answer(approvals.list().find((a) => a.conversation_id === 12)!.id, true);
  const r = await pending;
  expect(r.result).toContain("payment failed");
  expect(calls.some((c) => c.name === "confirm_order")).toBe(false);
}, 10_000);

test("Instamart tools go to the Instamart server, and checkout waits for the user's OK", async () => {
  const r = await runSwiggyTool(bot(), call("instamart_search_products", { query: "milk" }), 1, () => {}, false);
  expect(r.result).toContain("im search_products ok");
  const pending = runSwiggyTool(bot(), call("instamart_checkout", { addressId: "a1", paymentMethod: "Cash" }), 13, () => {}, false);
  while (!approvals.list().some((a) => a.conversation_id === 13)) await Bun.sleep(5);
  const a = approvals.list().find((a) => a.conversation_id === 13)!;
  expect(a.reason).toBe("Place this Instamart order");
  expect(a.command).toContain("Instamart order: 2× Amul Milk 500ml");
  expect(a.command).toContain("₹64");
  expect(a.command).toContain("Home 12 MG Road");
  approvals.answer(a.id, true);
  expect((await pending).result).toContain("Instamart order placed");
  expect(calls.some((c) => c.name === "place_food_order")).toBe(false);
  const s = await runSwiggyTool(bot(), call("instamart_checkout", { addressId: "a1" }), 14, () => {}, true);
  expect(s.result).toContain("Place this Instamart order");
});

test("booking a Dineout table waits for the user's OK and shows the restaurant, time and guests", async () => {
  const args = { restaurantId: "r1", slotId: "s1", itemId: "i1", reservationTime: 1798810200, guestCount: 4, latitude: 12.9, longitude: 77.6 };
  const pending = runSwiggyTool(bot(), call("dineout_book_table", args), 15, () => {}, false);
  while (!approvals.list().some((a) => a.conversation_id === 15)) await Bun.sleep(5);
  const a = approvals.list().find((a) => a.conversation_id === 15)!;
  expect(a.reason).toBe("Book this table");
  expect(a.command).toContain("Table at Toit");
  expect(a.command).toContain("Guests: 4");
  expect(a.command).toContain("free booking");
  approvals.answer(a.id, true);
  expect((await pending).result).toContain("Table booked");
  const s = await runSwiggyTool(bot(), call("dineout_book_table", args), 16, () => {}, true);
  expect(s.result).toContain("scheduled run can't place an order or a booking");
  expect(calls.filter((c) => c.name === "do:book_table").length).toBe(1);
});

test("bots that had the old food skill get the swiggy skill", async () => {
  const { Database } = await import("bun:sqlite");
  const file = `${require("os").tmpdir()}/gork-skill-${Date.now()}.db`;
  openDb(file);
  const raw = new Database(file);
  raw.run(`UPDATE bots SET skills = '["food","tools"]' WHERE id = 'gork'`);
  raw.close();
  expect(openDb(file).bot("gork")!.skills).toEqual(["swiggy", "tools"]);
  require("fs").rmSync(file, { force: true });
});

test("Swiggy's outage page is reported as an outage, not as disconnected, and clears once it's back", async () => {
  const up = swiggyHttp.fetch;
  Object.assign(swiggyHttp, { fetch: async () => new Response("<html>We'll be back shortly</html>", { status: 403, headers: { "content-type": "text/html" } }) });
  expect(await swiggyTools()).toEqual([]);
  expect(await swiggyProblem()).toContain("Swiggy is connected, but");
  Object.assign(swiggyHttp, { fetch: up });
  expect((await swiggyTools()).length).toBeGreaterThan(0);
  expect(await swiggyProblem()).toBeUndefined();
});
