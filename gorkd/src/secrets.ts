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

export const secrets = {
  async get(name: string): Promise<string | null> {
    return useFile ? (read()[name] ?? null) : Bun.secrets.get({ service: "gork", name });
  },
  async set(name: string, value: string): Promise<void> {
    if (!useFile) return Bun.secrets.set({ service: "gork", name, value });
    write({ ...read(), [name]: value });
  },
  async delete(name: string): Promise<boolean> {
    if (!useFile) return Bun.secrets.delete({ service: "gork", name });
    const o = read();
    if (!(name in o)) return false;
    delete o[name];
    write(o);
    return true;
  },
};
