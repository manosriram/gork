import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// ---- Secrets (API keys, passwords, OAuth tokens): the keychain on macOS; elsewhere a 0600 JSON file next to
// the db, since a headless Linux box has no keyring. ----

const useFile = process.platform !== "darwin";
const file = () => join(process.env.GORK_DATA ?? join(homedir(), ".gork"), "secrets.json");
const read = (): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(file(), "utf8"));
  } catch {
    return {};
  }
};
const write = (o: Record<string, string>) => {
  writeFileSync(file(), JSON.stringify(o), { mode: 0o600 });
  chmodSync(file(), 0o600);
};

const cache = new Map<string, Promise<string | null>>();
const cacheKey = (name: string) => `${useFile ? file() : "keychain"}:${name}`;

export const secrets = {
  async get(name: string): Promise<string | null> {
    const k = cacheKey(name);
    const hit = cache.get(k);
    if (hit) return hit;
    const p = (useFile ? Promise.resolve(read()[name] ?? null) : Bun.secrets.get({ service: "gork", name })).catch((e) => {
      cache.delete(k);
      throw e;
    });
    cache.set(k, p);
    return p;
  },
  async set(name: string, value: string): Promise<void> {
    const k = cacheKey(name);
    if (!useFile) await Bun.secrets.set({ service: "gork", name, value });
    else write({ ...read(), [name]: value });
    cache.set(k, Promise.resolve(value));
  },
  async delete(name: string): Promise<boolean> {
    const k = cacheKey(name);
    if (!useFile) {
      const ok = await Bun.secrets.delete({ service: "gork", name });
      cache.set(k, Promise.resolve(null));
      return ok;
    }
    const o = read();
    if (!(name in o)) {
      cache.set(k, Promise.resolve(null));
      return false;
    }
    delete o[name];
    write(o);
    cache.set(k, Promise.resolve(null));
    return true;
  },
};
