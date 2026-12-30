import { hostname } from "node:os";
import { tailnet, type Tailnet } from "./remote";

// ---- Who may call the API, before any route runs ----
// 1. The Host must be a name that can't belong to someone else's website (stops DNS rebinding).
// 2. A browser may only change things from Gork's own page (stops cross-site requests, also from Gork's own Chrome).
// 3. `tailscale serve` calls from 127.0.0.1, so a proxied request must carry the owner's Tailscale login.

const LOCAL_NAME = /^[a-z0-9-]+$|\.(ts\.net|local|lan|internal|home\.arpa|localhost)$/;
const IP = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/;

/** An IP address, a bare machine name, or a name outside the public DNS. GORK_HOSTS adds your own (comma-separated). */
export function ownHost(host: string | null): boolean {
  if (!host) return false;
  const name = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const extra = (process.env.GORK_HOSTS ?? "").toLowerCase().split(",").map((h) => h.trim()).filter(Boolean);
  return IP.test(name) || LOCAL_NAME.test(name) || extra.includes(name);
}

/** Came through a reverse proxy (tailscale serve or another), so its address says nothing about who's calling. */
export const proxied = (req: Request) => ["x-forwarded-for", "x-forwarded-host", "forwarded", "tailscale-user-login", "tailscale-funnel-request"].some((h) => req.headers.has(h));

const SAFE = new Set(["GET", "HEAD"]);
/** Pages that Google and Swiggy send the browser back to: they arrive from another site, and carry a one-time state. */
const RETURNS = /^\/api\/(google|swiggy)\/callback$/;

let self: { at: number; t: Promise<Tailnet | null> } | undefined;
/** This machine on the tailnet, asked for at most once a minute. */
const me = () => (self && Date.now() - self.at < 60_000 ? self : (self = { at: Date.now(), t: tailnet() })).t;
export const forgetSelf = () => void (self = undefined);

/** Why this request is refused, or null when it may go on. */
export async function refusal(req: Request): Promise<string | null> {
  const host = req.headers.get("host");
  if (!ownHost(host)) return `Gork doesn't answer to "${host ?? ""}". If that's its name, add it to GORK_HOSTS on the server.`;
  const origin = req.headers.get("origin");
  if (!SAFE.has(req.method)) {
    if (origin !== null && !sameOrigin(origin, host!)) return "Only Gork's own page can do that.";
  }
  const path = new URL(req.url).pathname;
  // Following a link to Gork from another site opens the page, which holds nothing by itself. Never the API, and never in a frame.
  const visit = !/^\/(api|mcp)(\/|$)/.test(path) && req.headers.get("sec-fetch-dest") === "document";
  if (req.headers.get("sec-fetch-site") === "cross-site" && !(SAFE.has(req.method) && (RETURNS.test(path) || visit))) return "Only Gork's own page can do that.";
  if (!proxied(req)) return null;
  const t = await me();
  const owner = process.env.GORK_OWNER || t?.login;
  if (!owner || req.headers.has("tailscale-funnel-request") || req.headers.get("tailscale-user-login")?.toLowerCase() !== owner.toLowerCase()) return "Only your own devices can use this Gork.";
  // Gork's own browser going out and back in through tailscale serve: a web page must not get to press Approve.
  const from = req.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (t && from === t.ip) return `Open Gork at 127.0.0.1 on ${hostname()} itself.`;
  return null;
}

function sameOrigin(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host.toLowerCase().replace(/:(80|443)$/, "") || new URL(origin).host === host.toLowerCase();
  } catch {
    return false; // "null": a sandboxed frame or a file
  }
}
