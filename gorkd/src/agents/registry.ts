import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Db } from "../db";
import { acpEngine } from "./acp";
import { claudeEngine } from "./claude";
import { opencodeEngine } from "./opencode";
import { dropToken } from "./mcpserve";
import type { Engine, EngineModel, EngineStatus } from "./types";

// ---- Which engine runs a model, and what each one offers ----
// Model ids: "claude-code:<model>" and "agy:<model>" run on those CLIs. Plain ids are OpenCode Go models: they run on
// `opencode serve` when OpenCode is installed (and the `engine` setting isn't "direct"), else on gorkd's own loop.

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

/** The engine that runs `model` for this chat, or null for gorkd's own loop (OpenCode Go's API directly). */
export async function engineFor(db: Db, model: string, incognito: boolean): Promise<{ engine: Engine; id: string } | null> {
  const { cli, id } = parseModel(model);
  if (cli) return { engine: engine(cli)!, id };
  // OpenCode Go: incognito chats stay on the direct API, so no CLI keeps a copy of them.
  if (incognito || (db.getSetting("engine") ?? process.env.GORK_ENGINE) === "direct") return null;
  const oc = engine("opencode");
  if (!oc) return null;
  const s = await oc.probe();
  return s.installed && !s.error ? { engine: oc, id } : null;
}

/** Each CLI's status, for the apps. A CLI that's slow to answer shows what it said last time (or "checking"). */
export async function engineStatus(): Promise<({ id: EngineId; name: string } & EngineStatus)[]> {
  return Promise.all(
    engines().map(async (e) => {
      const job = (statusJobs[e.id] ??= e.probe().catch((x) => ({ installed: false, error: (x as Error).message })).finally(() => delete statusJobs[e.id]));
      const s = await soon(job.then((v) => (lastStatus[e.id] = v)), 2500, lastStatus[e.id] ?? { installed: false, error: "Still checking…" });
      return { id: e.id, name: e.name, ...s };
    }),
  );
}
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

/** Forgets everything the engines keep for a chat (it was erased). */
export function forgetChat(conversationId: number) {
  const key = `c${conversationId}`;
  for (const e of list ?? []) e.forget(key);
  dropToken(key);
  for (const id of ["opencode", "claude-code", "agy"]) rmSync(sessionDir(id, key), { recursive: true, force: true });
}

export async function shutdownEngines() {
  await Promise.all((list ?? []).map((e) => e.shutdown().catch(() => {})));
}
