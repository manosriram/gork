# Ordering food with Swiggy's MCP server

Today a bot orders food by driving the Swiggy website in the browser. That's slow and breaks when the page changes.
Swiggy now runs its own MCP server (https://mcp.swiggy.com/builders/) with real tools for search, cart, ordering and tracking.
This plan swaps the browser for those tools.

## What Swiggy offers

- **Four servers**, all plain HTTPS (Streamable HTTP, stateless JSON, no sessions):
  - Food: `https://mcp.swiggy.com/food` (20 tools)
  - Instamart: `https://mcp.swiggy.com/im` (16 tools)
  - Dineout: `https://mcp.swiggy.com/dineout` (table booking)
  - Scenes: `https://mcp.swiggy.com/scenes` (events)
- **Food tools we need:** `get_addresses`, `search_restaurants`, `search_menu`, `get_restaurant_menu`, `update_food_cart`, `get_food_cart`, `flush_food_cart`, `fetch_food_coupons`, `apply_food_coupon`, `get_payment_options`, `place_food_order`, `check_payment_status`, `confirm_order`, `get_food_orders`, `get_food_order_details`, `track_food_order`, `get_food_delivery_status`.
- **Sign-in:** OAuth 2.1 with PKCE. Apps register themselves (`POST /auth/register`), so there's no client ID to apply for. You sign in with your phone number and an OTP on Swiggy's page.
- **Tokens:** they last days. The refresh token changes on every use. A 401 means refresh. A 419 means sign in again.
- **Payment:** cash on delivery works today. UPI works too: the order comes back as `PENDING_PAYMENT`, you pay in a UPI app, then the client polls `check_payment_status` and calls `confirm_order`.
- **Access:** a `localhost` redirect needs no approval from Swiggy. Any other redirect needs a builder application, which takes a couple of weeks.

## How it fits into Gork

### 1. A small MCP client (`server/src/swiggy.ts`)
- The servers are stateless JSON, so a client is just a `fetch` POST of JSON-RPC (`tools/list`, `tools/call`) with `Authorization: Bearer <token>`. No SDK needed.
- `tools/list` is fetched once and cached. Swiggy's own tool schemas are passed to the model as they are, with a `swiggy_` prefix on the names.
- Results come back with `structuredContent`. We give the model the short `content` text and keep the structured part for cards.
- On a 401 it refreshes the token once and retries. On a 419 it tells the user to reconnect Swiggy in Settings.

### 2. Connecting your Swiggy account
- Same shape as Google: `POST /api/swiggy/connect` returns Swiggy's sign-in page, and `GET /api/swiggy/callback` finishes it.
- The server registers itself once and stores the client ID. The access and refresh tokens go in the secrets store (`swiggy-client`, `swiggy-token`, `swiggy-refresh`), never in the database.
- The server runs on the homelab, so the sign-in comes back through the Mac app's `127.0.0.1` port, like Google. That keeps us on a `localhost` redirect, so no builder application is needed.
- Settings gets a "Swiggy" row under Connections: Connect, or the connected phone number and Disconnect (`POST /auth/logout`).

### 3. Which bots get it
- A new skill, `food`, added to `SKILLS`. Gork has it too, like every skill.
- A bot with `food` gets the Food tools only when Swiggy is connected. Without the connection it falls back to the browser, like today.
- We leave out `create_address`, `delete_address` and `report_error`. You manage addresses in the Swiggy app.
- Gork's delegate guide adds "food: ordering food, groceries, reorders".

### 4. Nothing gets ordered without you saying yes
- `place_food_order` (and later `checkout` and `place_event_order`) always goes through `askApproval`, even with Auto mode on.
- The approval card shows the restaurant, items with quantities, the total after fees and coupons, the address, the payment method and the ETA.
- Scheduled tasks don't wait for you, so a task run can't place an order. It can still fill the cart and tell you it's ready. This is the one exception to "tasks never wait", because it spends money.
- Payment is cash on delivery by default. For UPI, the card shows the UPI link, and the server polls `check_payment_status` and then calls `confirm_order`.
- After ordering, the reply shows `track_food_order`'s status, and "where's my order" asks again.

## The two examples

### "Order a mosambi juice under 150"
1. `get_addresses`: pick the default address, or ask if there are several and none is marked default.
2. `search_menu` with `mosambi juice`.
3. Keep items priced at ₹150 or less. Among them, prefer a good rating and a short ETA.
4. `flush_food_cart`, then `update_food_cart` with the one item.
5. `get_food_cart` for the real total. "Under 150" means the total you pay. If fees push it over ₹150, say so and offer the next option, or ask whether the item price alone is enough.
6. `fetch_food_coupons`: apply one only if it's valid for cash on delivery and lowers the total.
7. Approval card, then `place_food_order`, then the tracking status in the reply.

### "Reorder me my previous order from that hotel"
1. Work out "that hotel": the restaurant named earlier in this chat if there is one, otherwise match the name against `get_food_orders`. If two match, ask.
2. Take the latest delivered order from that restaurant, and get its items and options with `get_food_order_details`.
3. `flush_food_cart`, then `update_food_cart` with the same items, variants and add-ons.
4. `get_food_cart`: if an item is gone or the price changed, say exactly what changed.
5. Approval card showing old total next to new total, then `place_food_order`.

## The work, in reviewable commits

1. `server: a small client for Swiggy's MCP server`: JSON-RPC over fetch, token refresh, tests against a fake MCP server.
2. `server: connect a Swiggy account`: OAuth with PKCE, self-registration, connect, callback and disconnect routes, tokens in secrets.
3. `server: a food skill that uses Swiggy's tools`: the skill, the tools in `agent.ts`, the guide text, step labels.
4. `server: orders always wait for your OK`: approval card, no orders from scheduled runs, UPI polling.
5. `Mac app: connect Swiggy in Settings`: the Connections row, and `food` in the bot editor's skill list.
6. `Android: connect Swiggy in Settings`: same, if Android has a Connections screen by then.
7. Later, separate PRs: Instamart ("add milk and eggs"), then Dineout and Scenes.

## Questions for you

- Cash on delivery only at first, or UPI from the start?
- "Under 150": total paid, or item price?
- Should a scheduled task be allowed to order on its own (like a daily juice at 4 PM), or only fill the cart?
- Should Instamart come in the first PR, or after food works?
