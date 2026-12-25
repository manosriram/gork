import { expect, test } from "bun:test";
import { openDb } from "./db";
import { integrations, integrationsHttp } from "./integrations";

test("integrations report what's connected without leaking secrets", async () => {
  const db = openDb(":memory:", { starters: true });
  db.setSetting("google_accounts", JSON.stringify([{ email: "a@x.com" }, { email: "b@x.com", needs_reconnect: true }]));
  process.env.GORK_IMMICH_URL = "http://photos.lan:2283";
  process.env.GORK_IMMICH_KEY = "secret-immich-key";
  const real = integrationsHttp.fetch;
  integrationsHttp.fetch = async (url: string) => new Response("{}", { status: url.includes("Backrest") ? 401 : 200 });
  try {
    const list = await integrations(db);
    const by = Object.fromEntries(list.map((i) => [i.id, i]));
    expect(by.google.status).toBe("attention");
    expect(by.google.detail).toContain("b@x.com");
    db.setSetting("google_accounts", JSON.stringify([{ email: "a@x.com" }, { email: "b@x.com", drive: true }]));
    expect((await integrations(db)).find((i) => i.id === "google")).toMatchObject({ name: "Google", status: "connected", detail: "a@x.com (Calendar only), b@x.com (Calendar and Drive)" });
    expect(by.immich).toMatchObject({ status: "connected", detail: "photos.lan:2283" });
    expect(by.backrest.status).toBe("attention");
    expect(by.email.status).toBe("off");
    expect(by.phone.status).toBe("off");
    expect(JSON.stringify(list)).not.toContain("secret-immich-key");
  } finally {
    integrationsHttp.fetch = real;
    delete process.env.GORK_IMMICH_URL;
    delete process.env.GORK_IMMICH_KEY;
  }
});

test("Immich is saved only after Immich accepts the key", async () => {
  const { setImmich } = await import("./integrations");
  const { secrets } = await import("./secrets");
  const real = integrationsHttp.fetch, realSecrets = { ...secrets };
  const store = new Map<string, string>(); // never the real keychain
  Object.assign(secrets, { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => store.delete(k) });
  integrationsHttp.fetch = async (_url: string, init?: RequestInit) => new Response("{}", { status: (init?.headers as any)?.["x-api-key"] === "good" ? 200 : 401 });
  try {
    expect(await setImmich({ url: "ftp://x", key: "good" })).toContain("http://");
    expect(await setImmich({ url: "http://photos.lan:2283", key: "bad" })).toContain("didn't accept");
    expect(await setImmich({ url: "http://photos.lan:2283/", key: "good" })).toBeNull();
    expect(await secrets.get("immich-url")).toBe("http://photos.lan:2283");
    expect(await setImmich({ url: "" })).toBeNull();
    expect(await secrets.get("immich-key")).toBeNull();
  } finally {
    integrationsHttp.fetch = real;
    Object.assign(secrets, realSecrets);
  }
});
