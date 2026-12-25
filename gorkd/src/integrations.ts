// What Gork is connected to, for the app's Integrations page. Only names and status: no keys, tokens or URLs with secrets.
import type { Db } from "./db";
import { googleAccounts } from "./google";
import { mailAccounts } from "./mail";
import { phone } from "./phone";
import { immich } from "./photos";
import { webSecrets } from "./web";
import { secrets } from "./secrets";
import { swiggyStatus } from "./swiggy";

export type Integration = { id: string; name: string; status: "connected" | "attention" | "off"; detail: string };

/** Swapped in tests. */
export const integrationsHttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(3000) }) };

const ping = async (url: string, init?: RequestInit) => {
  const r = await integrationsHttp.fetch(url, init).catch(() => null);
  return r ? r.status : 0;
};

export async function integrations(db: Db): Promise<Integration[]> {
  const google = googleAccounts(db);
  const mail = mailAccounts(db);
  const cards = db.cards();
  const im = await immich().catch(() => null);
  const backrestUrl = (process.env.GORK_BACKREST_URL ?? (await secrets.get("backrest-url").catch(() => null)) ?? "http://127.0.0.1:9898").replace(/\/+$/, "");
  const gatusUrl = (process.env.GORK_GATUS_URL ?? (await secrets.get("gatus-url").catch(() => null)))?.replace(/\/+$/, "");
  const driveUrl = (process.env.GORK_COPYPARTY_URL ?? (await secrets.get("copyparty-url").catch(() => null)))?.replace(/\/+$/, "");
  const [immichStatus, backrestStatus, web, gatusStatus, driveStatus] = await Promise.all([
    im ? ping(`${im.url}/api/server/ping`) : Promise.resolve(-1),
    ping(`${backrestUrl}/v1.Backrest/GetSummaryDashboard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
    webSecrets.get().catch(() => null),
    gatusUrl ? ping(`${gatusUrl}/api/v1/endpoints/statuses`) : Promise.resolve(-1),
    driveUrl ? ping(`${driveUrl}/`) : Promise.resolve(-1),
  ]);
  const service = (id: string, name: string, url: string | undefined, status: number): Integration =>
    status === -1 ? { id, name, status: "off", detail: "Not set up" } : { id, name, status: status === 200 ? "connected" : "attention", detail: status === 200 ? new URL(url!).host : `Can't reach ${new URL(url!).host}` };
  const swiggy = await swiggyStatus();
  const stale = google.filter((a) => a.needs_reconnect).map((a) => a.email);
  return [
    google.length
      ? { id: "google", name: "Google", status: stale.length ? "attention" : "connected", detail: stale.length ? `Reconnect ${stale.join(", ")}` : google.map((a) => `${a.email} (${a.drive ? "Calendar and Drive" : "Calendar only"})`).join(", ") }
      : { id: "google", name: "Google", status: "off", detail: "Not connected" },
    mail.length
      ? { id: "email", name: "Email", status: "connected", detail: `${mail.length} account${mail.length > 1 ? "s" : ""} connected` }
      : { id: "email", name: "Email", status: "off", detail: "No account added" },
    immichStatus === -1
      ? { id: "immich", name: "Immich", status: "off", detail: "Not connected" }
      : { id: "immich", name: "Immich", status: immichStatus === 200 ? "connected" : "attention", detail: immichStatus === 200 ? new URL(im!.url).host : `Can't reach ${new URL(im!.url).host}` },
    { id: "phone", name: "Android phone", status: phone.connected() ? "connected" : "off", detail: phone.connected() ? "Online" : "Offline: open Gork on the phone with Tailscale on" },
    backrestStatus === 200
      ? { id: "backrest", name: "Backrest", status: "connected", detail: new URL(backrestUrl).host }
      : backrestStatus === 401 || backrestStatus === 403
        ? { id: "backrest", name: "Backrest", status: "attention", detail: "Needs a login: set backrest-user and backrest-pass on the server" }
        : { id: "backrest", name: "Backrest", status: "off", detail: `Can't reach ${new URL(backrestUrl).host}` },
    service("gatus", "Gatus", gatusUrl, gatusStatus),
    service("copyparty", "Copyparty", driveUrl, driveStatus),
    { id: "web", name: "Brave Search", status: web ? "connected" : "off", detail: web ? "Web search on" : "Off: bots read pages but can't search" },
    { id: "swiggy", name: "Swiggy", status: swiggy, detail: swiggy === "connected" ? "Food, Instamart and Dineout on" : swiggy === "attention" ? "Signed out: connect again" : "Not connected" },
    { id: "cards", name: "Payment cards", status: cards.length ? "connected" : "off", detail: cards.length ? cards.map((c) => `${c.brand} ·${c.last4}`).join(", ") : "None added" },
  ];
}

/** Saves Immich's address and API key after Immich accepts them; empty url removes both. Returns an error, or null. */
export async function setImmich(body: { url?: unknown; key?: unknown }): Promise<string | null> {
  const url = typeof body.url === "string" ? body.url.trim().replace(/\/+$/, "") : "";
  if (!url) {
    await secrets.delete("immich-url").catch(() => {});
    await secrets.delete("immich-key").catch(() => {});
    return null;
  }
  if (!/^https?:\/\/[^\s/]+/.test(url)) return "The address must start with http:// or https://";
  // A blank key keeps the saved one, so the address can change without pasting the key again.
  const key = (typeof body.key === "string" && body.key.trim()) || (await secrets.get("immich-key").catch(() => null));
  if (!key) return "Paste an Immich API key (Immich › Account settings › API keys)";
  const r = await integrationsHttp.fetch(`${url}/api/users/me`, { headers: { "x-api-key": key } }).catch(() => null);
  if (!r) return `Couldn't reach ${url}`;
  if (r.status === 401 || r.status === 403) return "Immich didn't accept that API key";
  if (!r.ok) return `Immich answered ${r.status}`;
  await secrets.set("immich-url", url);
  await secrets.set("immich-key", key);
  return null;
}
