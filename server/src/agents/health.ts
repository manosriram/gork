import { homedir, userInfo } from "node:os";
import { engines, noteStatus } from "./registry";
import type { Engine } from "./types";

// ---- How each agent CLI is doing: there, signed in, answering ----

export type CliHealth = {
  id: Engine["id"];
  name: string;
  status: "healthy" | "needs_auth" | "not_installed" | "degraded";
  installed: boolean;
  signedIn: boolean | null; // null: couldn't tell
  version: string | null;
  latencyMs: number; // how long the check took
  checkedAt: number;
  /** What to run on the server to sign in, or null when it's done in the app (OpenCode's key). */
  authHint: string | null;
  error: string | null;
};

const TTL = 10 * 60_000;
const last = new Map<string, CliHealth>();
const jobs = new Map<string, Promise<CliHealth>>();
export const forgetHealth = () => last.clear();

/** Every CLI's health. Checks at most every ten minutes, unless `force`. */
export const clisHealth = (force = false): Promise<CliHealth[]> => Promise.all(engines().map((e) => check(e, force)));

export function check(e: Engine, force = false): Promise<CliHealth> {
  const have = last.get(e.id);
  if (!force && have && Date.now() - have.checkedAt < TTL) return Promise.resolve(have);
  const running = jobs.get(e.id);
  if (running) return running;
  const job = (async () => {
    const t0 = performance.now();
    const s = await e.probe(true).catch((x) => ({ installed: true, flaky: true, error: (x as Error).message, version: undefined, signedIn: undefined }));
    noteStatus(e.id, s);
    const h: CliHealth = {
      id: e.id,
      name: e.name,
      status: !s.installed ? "not_installed" : s.signedIn === false ? "needs_auth" : s.error || s.signedIn === undefined ? "degraded" : "healthy",
      installed: s.installed,
      signedIn: s.signedIn ?? null,
      version: s.version ?? null,
      latencyMs: Math.round(performance.now() - t0),
      checkedAt: Date.now(),
      authHint: signInCommand(e.id),
      error: s.error ?? null,
    };
    last.set(e.id, h);
    return h;
  })().finally(() => jobs.delete(e.id));
  jobs.set(e.id, job);
  return job;
}

/** The command that signs a CLI in as the user Gork runs as: on a homelab box that's usually not the one you log in as. */
export function signInCommand(id: Engine["id"], user = userInfo().username, home = homedir()): string | null {
  const cmd = { "claude-code": "claude auth login", agy: "agy login --no-browser", opencode: null }[id];
  if (!cmd) return null;
  if (user === "root" || /^\/(home|Users)\//.test(home)) return cmd;
  return `sudo -u ${user} -H ${home}/.local/bin/${cmd}`; // a service's own user has no shell setup, so no PATH to it
}
