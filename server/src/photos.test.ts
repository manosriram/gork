import { afterAll, expect, test } from "bun:test";
import { openDb } from "./db";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { createServer } from "./main";
import { photoImage, photosTool, namedPeople, runPhotosTool } from "./photos";

const ID = "11111111-2222-3333-4444-555555555555";
const ID2 = "11111111-2222-3333-4444-666666666666";
const seen: { path: string; body?: any; key: string | null }[] = [];
const fake = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    seen.push({ path: u.pathname + u.search, body: req.method === "POST" ? await req.json() : undefined, key: req.headers.get("x-api-key") });
    if (u.pathname === "/api/people") return Response.json({ people: [{ id: "p1", name: "Amma" }, { id: "p2", name: "" }] });
    if (u.pathname === "/api/search/person") return Response.json(u.searchParams.get("name")?.toLowerCase() === "amma" ? [{ id: "p1", name: "Amma" }] : []);
    if (u.pathname === "/api/search/metadata" || u.pathname === "/api/search/smart")
      return Response.json({ assets: { items: [
        { id: ID, originalFileName: "IMG_1.jpg", localDateTime: "2026-05-01T10:00:00", exifInfo: { city: "Chennai" }, people: [{ name: "Amma" }] },
        { id: ID2, originalFileName: "IMG_2.jpg", localDateTime: "2026-04-01T10:00:00", people: [{ name: "Amma" }, { name: "" }] },
      ], nextPage: null } });
    if (u.pathname === `/api/assets/${ID}/thumbnail`) return new Response("jpeg", { headers: { "content-type": "image/jpeg" } });
    return new Response("no", { status: 404 });
  },
});
process.env.GORK_IMMICH_URL = `http://localhost:${fake.port}/`;
process.env.GORK_IMMICH_KEY = "k";
process.env.GORK_API_KEY = "test-key"; // CI has no keychain key
afterAll(() => (fake.stop(true), delete process.env.GORK_IMMICH_URL, delete process.env.GORK_IMMICH_KEY, delete process.env.GORK_API_KEY));
const call = (args: object) => ({ id: "c", name: "photos", arguments: JSON.stringify(args) });

test("photos of a person: resolves the name, lists the newest, and returns thumbnails to show", async () => {
  const r = await runPhotosTool(call({ people: ["amma"], taken_after: "2026-01-01", limit: 99 }));
  expect(r.result).toContain("2026-05-01, Chennai, with Amma");
  expect(r.files.map((f) => f.url)).toEqual([`/api/photos/${ID}`, `/api/photos/${ID2}`]);
  const search = seen.find((s) => s.path === "/api/search/metadata")!;
  expect(search.body).toMatchObject({ personIds: ["p1"], takenAfter: "2026-01-01T00:00:00.000Z", size: 30, order: "desc" });
  expect(seen.every((s) => s.key === "k")).toBe(true);
});

test("words use smart search; an unknown person is an error the bot can ask about", async () => {
  await runPhotosTool(call({ query: "beach" }));
  expect(seen.at(-1)).toMatchObject({ path: "/api/search/smart", body: { query: "beach" } });
  expect((await runPhotosTool(call({ people: ["Nobody"] }))).result).toMatch(/^Error: no one called "Nobody"/);
});

test("the image route proxies Immich and refuses ids that aren't asset ids", async () => {
  const ok = await photoImage(ID, null);
  expect([ok.status, await ok.text()]).toEqual([200, "jpeg"]);
  expect(seen.at(-1)!.path).toBe(`/api/assets/${ID}/thumbnail?size=thumbnail`);
  expect((await photoImage("../people", "preview")).status).toBe(404);
});

test("a known name in the query is used as a person, and the tool lists who's named", async () => {
  expect(photosTool((await namedPeople()).map((p) => p.name)).function.description).toContain("People named in Immich: Amma.");
  const r = await runPhotosTool(call({ people: [], query: "Amma alone, no one else" }));
  expect(seen.at(-1)).toMatchObject({ path: "/api/search/metadata", body: { personIds: ["p1"] } });
  expect(r.result).toContain("photos of Amma, shown");
  await runPhotosTool(call({ query: "amma at the beach" }));
  expect(seen.at(-1)).toMatchObject({ path: "/api/search/smart", body: { personIds: ["p1"], query: "at the beach" } });
});

test("only: drops photos with anyone else in them", async () => {
  const r = await runPhotosTool(call({ people: ["Amma"], only: true, query: "garden", limit: 5 }));
  expect(seen.at(-1)).toMatchObject({ path: "/api/search/metadata", body: { personIds: ["p1"], size: 200 } });
  expect(r.files.map((f) => f.url)).toEqual([`/api/photos/${ID}`]);
});

test("Gork hands photo requests to the bot with the Photos skill, and shows what it found", async () => {
  const tools: Record<string, string[]> = {};
  const chat: ChatFn = async function* (_cfg, messages, t) {
    const who = String((messages[0] as { content: string }).content).split(/[ .,]/)[2];
    tools[who] ??= (t ?? []).map((x) => x.function.name);
    const last = messages.at(-1)!;
    if (who === "Gork" && last.role === "tool") return;
    if (who === "Gork") yield { toolCalls: [{ id: "d", name: "delegate", arguments: JSON.stringify({ bot: "pics", needs: ["photos"] }) }] };
    else if (last.role === "tool") yield { text: "Here are Amma's photos." };
    else yield { toolCalls: [{ id: "p", name: "photos", arguments: JSON.stringify({ people: ["Amma"] }) }] };
  };
  const db = openDb(":memory:", { starters: true });
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, engine: scripted(chat) });
  try {
    const api = (path: string, body?: unknown) => fetch(srv.url.href + "api" + path, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined });
    await api("/bots", { name: "Pics", persona: "You are Pics.", skills: ["photos"] });
    const convo = await (await api("/bots/gork/conversations", {})).json();
    await (await api(`/conversations/${convo.id}/messages`, { content: "photos of amma" })).text();
    expect(tools.Gork).not.toContain("photos");
    expect(tools.Pics).toContain("photos");
    const reply = db.messages(convo.id).at(-1)!;
    expect([reply.content, reply.files?.map((f) => f.url)]).toEqual(["Here are Amma's photos.", [`/api/photos/${ID}`, `/api/photos/${ID2}`]]);
  } finally {
    srv.stop(true);
  }
});
