import type { FileRef } from "./phone";
import type { Tool, ToolCall } from "./types";
import { secrets } from "./secrets";

// ---- Immich photos: find photos by person, what's in them, and date. The apps show what's found as thumbnails
// under the reply, loaded through the server (/api/photos/:id) so the Immich key never leaves the server. ----

/** Immich's address and API key: env first (local runs), else the secrets store ("immich-url", "immich-key"). */
export async function immich(): Promise<{ url: string; key: string } | null> {
  const [rawUrl, key] = await Promise.all([
    process.env.GORK_IMMICH_URL ?? secrets.get("immich-url").catch(() => null),
    process.env.GORK_IMMICH_KEY ?? secrets.get("immich-key").catch(() => null),
  ]);
  const url = (rawUrl ?? "").replace(/\/+$/, "");
  return url && key ? { url, key } : null;
}

async function api(cfg: { url: string; key: string }, path: string, body?: unknown, timeout = 20_000): Promise<any> {
  const r = await fetch(cfg.url + "/api" + path, {
    method: body ? "POST" : "GET",
    headers: { "x-api-key": cfg.key, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error(`Immich answered ${r.status}${r.status === 401 || r.status === 403 ? " (check the API key and its permissions)" : ""}`);
  return r.json();
}

// Named people in Immich, so the model fills `people` instead of putting a name in `query` (where it's a picture search).
// Refreshed stale-while-revalidate in the background after 5 min so a turn never stalls behind an Immich fetch.
let peopleCache: { at: number; list: { id: string; name: string }[] } | undefined;
let peopleInflight: Promise<{ id: string; name: string }[]> | undefined;
function refreshPeople(cfg: { url: string; key: string }): Promise<{ id: string; name: string }[]> {
  if (peopleInflight) return peopleInflight;
  peopleInflight = api(cfg, "/people?size=1000&withHidden=false", undefined, 5_000)
    .then((r) => {
      const list = (r.people ?? []).filter((p: any) => p.name).map((p: any) => ({ id: p.id, name: p.name }));
      peopleCache = { at: Date.now(), list };
      return list;
    })
    .catch(() => {
      peopleCache = { at: Date.now() - 4 * 60_000, list: peopleCache?.list ?? [] }; // retry in a minute
      return peopleCache.list;
    })
    .finally(() => {
      peopleInflight = undefined;
    });
  return peopleInflight;
}
export async function namedPeople(): Promise<{ id: string; name: string }[]> {
  const cfg = await immich();
  if (!cfg) return [];
  if (peopleCache) {
    if (Date.now() - peopleCache.at >= 5 * 60_000) void refreshPeople(cfg);
    return peopleCache.list;
  }
  return refreshPeople(cfg);
}

export function photosTool(names: string[]): Tool {
  return {
    type: "function",
    function: {
      name: "photos",
      description:
        "Search the user's photo library (Immich). The photos found are shown to the user as thumbnails under your reply, so don't list file names, ids or links: say briefly what you found." +
        (names.length ? `\nPeople named in Immich: ${names.join(", ")}. A person goes in \`people\`, never in \`query\`.` : ""),
      parameters: {
        type: "object",
        properties: {
          people: { type: "array", items: { type: "string" }, description: "People who must be in the photos, by their Immich name" },
          look: { type: "boolean", description: "True when the user asks what's in the photos: you see the first 4" },
          only: { type: "boolean", description: "True when the user wants photos with just these people and no one else" },
          query: { type: "string", description: "What else is in the photos, in plain words (e.g. 'beach at sunset', 'birthday cake'), never a person's name. Leave out to get the newest photos of the people." },
          taken_after: { type: "string", description: "YYYY-MM-DD" },
          taken_before: { type: "string", description: "YYYY-MM-DD" },
          limit: { type: "number", description: "How many to show, 1-30 (default 12)" },
        },
      },
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAssetId = (id: string) => UUID.test(id);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function runPhotosTool(call: ToolCall): Promise<{ result: string; files: FileRef[] }> {
  const fail = (m: string) => ({ result: `Error: ${m}`, files: [] });
  const cfg = await immich();
  if (!cfg) return fail("Immich isn't set up on Gork's server (no address or API key).");
  let a: { people?: unknown; only?: unknown; query?: unknown; taken_after?: unknown; taken_before?: unknown; limit?: unknown };
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return fail("arguments were not valid JSON");
  }
  try {
    const names = Array.isArray(a.people) ? a.people.filter((n): n is string => typeof n === "string" && !!n.trim()).map((n) => n.trim()).slice(0, 5) : [];
    let query = typeof a.query === "string" ? a.query.trim() : "";
    // A known name in the query means that person: a picture search for a name finds random photos.
    for (const p of await namedPeople()) {
      const re = new RegExp(`(^|[^\\p{L}])${escape(p.name)}(?=$|[^\\p{L}])`, "iu");
      if (!re.test(query)) continue;
      if (!names.some((n) => n.toLowerCase() === p.name.toLowerCase())) names.push(p.name);
      query = query.replace(re, "$1").replace(/\s+/g, " ").trim();
    }
    if (!/\p{L}{3}/u.test(query.replace(/\b(photos?|pictures?|pics?|of|and|with|alone|only|just|no one else|nobody else)\b/gi, ""))) query = "";
    const personIds: string[] = [];
    for (const name of names) {
      const found: { id: string; name: string }[] = await api(cfg, `/search/person?name=${encodeURIComponent(name)}`);
      const named = found.filter((p) => p.name);
      if (!named.length) return fail(`no one called "${name}" in Immich. Ask the user who they mean.`);
      personIds.push((named.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? named[0]).id);
    }
    const only = a.only === true && personIds.length > 0;
    const day = (v: unknown, end: boolean) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T${end ? "23:59:59.999" : "00:00:00.000"}Z` : undefined);
    const size = Math.min(30, Math.max(1, Math.round(Number(a.limit) || 12)));
    // "No one else" is checked here, so fetch more than we'll show.
    const filter = { ...(personIds.length ? { personIds } : {}), takenAfter: day(a.taken_after, false), takenBefore: day(a.taken_before, true), size: only ? 200 : size, withExif: true };
    if (!query && !personIds.length && !filter.takenAfter && !filter.takenBefore) return fail("give at least people, a query or a date");
    // Smart search doesn't return who's in each photo, so "only" uses the metadata search and drops the query.
    const res = query && !only ? await api(cfg, "/search/smart", { ...filter, query }) : await api(cfg, "/search/metadata", { ...filter, order: "desc", withPeople: true });
    let items: any[] = res?.assets?.items ?? [];
    if (only) items = items.filter((p) => (p.people ?? []).length === personIds.length).slice(0, size);
    if (!items.length) return { result: "No photos found.", files: [] };
    const lines = items.map((p) => {
      const place = [p.exifInfo?.city, p.exifInfo?.country].filter(Boolean).join(", ");
      const who = (p.people ?? []).map((x: any) => x.name).filter(Boolean).join(", ");
      return `- ${String(p.localDateTime ?? p.fileCreatedAt ?? "").slice(0, 10)}${place ? `, ${place}` : ""}${who ? `, with ${who}` : ""}${p.type === "VIDEO" ? " (video)" : ""}`;
    });
    const files = items.filter((p) => isAssetId(p.id)).map((p) => ({ name: String(p.originalFileName ?? "photo"), url: `/api/photos/${p.id}`, size: 0 }));
    const searched = `${names.length ? `of ${names.join(", ")}${only ? " alone" : ""}` : ""}${query ? ` showing “${query}”` : ""}`.trim();
    return { result: `Found ${items.length}${!only && res.assets.nextPage ? "+" : ""} photos ${searched}, shown to the user:\n${lines.join("\n")}`, files };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** A found photo's preview as a data: URL, for a model that takes images. */
export async function photoForModel(id: string): Promise<string | null> {
  const r = await photoImage(id, "preview").catch(() => null);
  if (!r?.ok) return null;
  return `data:${r.headers.get("content-type") ?? "image/jpeg"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
}

/** GET /api/photos/:id?size=thumbnail|preview: the image from Immich. */
export async function photoImage(id: string, size: string | null): Promise<Response> {
  const cfg = await immich();
  if (!cfg || !isAssetId(id)) return new Response("Not found", { status: 404 });
  const r = await fetch(`${cfg.url}/api/assets/${id}/thumbnail?size=${size === "preview" ? "preview" : "thumbnail"}`, { headers: { "x-api-key": cfg.key }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) return new Response("Not found", { status: 404 });
  return new Response(r.body, { headers: { "content-type": r.headers.get("content-type") ?? "image/jpeg", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'" } });
}
