import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { acpEngine } from "./acp";
import { claudeEngine } from "./claude";
import { opencodeEngine } from "./opencode";
import { dropToken } from "./mcpserve";
import type { Engine, EngineModel, EngineStatus } from "./types";

// ---- Which engine runs a model, and what each one offers ----
// Model ids: "claude-code:<model>" and "agy:<model>" run on those CLIs. Plain ids are OpenCode Go models: they run on
// `opencode serve`.

export type EngineId = Engine["id"];
const PREFIX: Record<string, EngineId> = { "claude-code": "claude-code", agy: "agy" };

let apiKey: () => Promise<string | null> = async () => null;
let list: Engine[] | undefined;

/** Called once at startup with how to read OpenCode Go's key. Tests pass their own engines. */
export function setupEngines(o: { apiKey?: () => Promise<string | null>; engines?: Engine[] }) {
  if (o.apiKey) apiKey = o.apiKey;
  if ("engines" in o) {
    // engines: undefined goes back to the real CLIs.
    list = o.engines;
    for (const m of [lastStatus, lastModels]) for (const k of Object.keys(m)) delete m[k];
  }
}
export function engines(): Engine[] {
  return (list ??= [
    // GORK_OPENCODE_PROVIDER / GORK_OPENCODE_CONFIG let OpenCode run another provider (its own config shape), e.g. for tests.
    opencodeEngine({ apiKey: () => apiKey(), provider: process.env.GORK_OPENCODE_PROVIDER || undefined, extraConfig: envJson("GORK_OPENCODE_CONFIG") }),
    claudeEngine(),
    acpEngine(),
  ]);
}
function envJson(name: string): object | undefined {
  const v = process.env[name];
  if (!v) return undefined;
  try {
    return JSON.parse(v);
  } catch {
    console.warn(`${name} isn't JSON; ignoring it`);
    return undefined;
  }
}
export const engine = (id: string) => engines().find((e) => e.id === id);

/** Splits a model id into its CLI and the CLI's own id. No CLI: an OpenCode Go model. */
export function parseModel(model: string): { cli?: EngineId; id: string } {
  const i = model.indexOf(":");
  const cli = i > 0 ? PREFIX[model.slice(0, i)] : undefined;
  return cli ? { cli, id: model.slice(i + 1) } : { id: model };
}
export const isAgentModel = (model: string) => !!parseModel(model).cli;

/** The engine that runs `model`, and the CLI's own id for it. */
export function engineFor(model: string): { engine: Engine; id: string } {
  const { cli, id } = parseModel(model);
  return { engine: engine(cli ?? "opencode")!, id };
}

/** Why `e` can't take a message now, or null. Asks the CLI only when what's known is bad or missing, so a message
 *  doesn't wait for the check; a check that merely failed (`flaky`) doesn't stop it either. */
export async function engineProblem(e: Engine): Promise<string | null> {
  const bad = (s?: EngineStatus) => !s || !s.installed || (!!s.error && !s.flaky);
  let s: EngineStatus | undefined = lastStatus[e.id];
  if (bad(s)) lastStatus[e.id] = s = await e.probe(true).catch((x) => ({ installed: true, flaky: true, error: (x as Error).message }));
  else void engineStatus().catch(() => {});
  return bad(s) ? s!.error ?? `${e.name} can't be used on the server.` : null;
}

/** Each CLI's status, for the apps. A CLI that's slow to answer shows what it said last time (or "checking"). */
export async function engineStatus(): Promise<({ id: EngineId; name: string } & EngineStatus)[]> {
  return Promise.all(
    engines().map(async (e) => {
      const job = (statusJobs[e.id] ??= e.probe().catch((x) => ({ installed: false, error: (x as Error).message })).finally(() => delete statusJobs[e.id]));
      const s = await soon(job.then((v) => (lastStatus[e.id] = v)), 2500, lastStatus[e.id] ?? { installed: false, flaky: true, error: "Still checking…" });
      return { id: e.id, name: e.name, ...s };
    }),
  );
}
export const noteStatus = (id: EngineId, s: EngineStatus) => void (lastStatus[id] = s);
const statusJobs: Record<string, Promise<EngineStatus>> = {};
const lastStatus: Record<string, EngineStatus> = {};

/** Models of the CLIs that are installed, with their namespaced ids ("claude-code:opus"). OpenCode's are OpenCode Go's
 *  own list, which providers.ts already has. Answers within a few seconds: a slow list comes from the last good one. */
export async function agentModels(): Promise<(EngineModel & { provider: EngineId })[]> {
  const out = await Promise.all(
    engines()
      .filter((e) => e.id !== "opencode")
      .map(async (e) => {
        const job = (modelJobs[e.id] ??= (async () => {
          const s = await e.probe();
          if (!s.installed || s.error) return [];
          return (await e.models()).map((m) => ({ ...m, id: `${e.id}:${m.id}`, provider: e.id }));
        })()
          .catch(() => lastModels[e.id] ?? [])
          .finally(() => delete modelJobs[e.id]));
        return soon(job.then((v) => (lastModels[e.id] = v)), 3000, lastModels[e.id] ?? []);
      }),
  );
  return out.flat();
}
const modelJobs: Record<string, Promise<(EngineModel & { provider: EngineId })[]>> = {};
const lastModels: Record<string, (EngineModel & { provider: EngineId })[]> = {};

/** `p`'s value, or `fallback` if it takes longer than `ms` (p keeps going). */
function soon<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

/** The working folder of a Gork session on an engine. */
export function sessionDir(engineId: string, key: string) {
  return join(process.env.GORK_DATA ?? join(homedir(), ".gork"), "agents", engineId, key.replace(/[^\w.-]+/g, "_"));
}

/** Drops a session from every engine, with what each CLI saved of it. `session`: the CLI session it had. */
export async function eraseSession(key: string, session?: { engine: string; id: string } | null) {
  dropToken(key);
  await Promise.all(
    engines().map(async (e) => {
      const cwd = sessionDir(e.id, key), id = session?.engine === e.id ? session.id : undefined;
      if (!id && !existsSync(cwd)) return e.forget(key); // this engine never ran it
      await e.erase(key, id, cwd).catch((x) => console.warn(`${e.name}: couldn't erase a session: ${(x as Error).message}`));
      rmSync(cwd, { recursive: true, force: true });
    }),
  );
}
/** The session key of a chat's replies. */
export const chatKey = (conversationId: number) => `c${conversationId}`;

export async function shutdownEngines() {
  await Promise.all((list ?? []).map((e) => e.shutdown().catch(() => {})));
}
