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
export function setupEngines(o: { apiKey?: () => Promise<string | null>; engines?: Engine[]; models?: ModelStore }) {
  if (o.apiKey) apiKey = o.apiKey;
  if (o.models) (store = o.models), known.clear();
  if ("engines" in o) {
    // engines: undefined goes back to the real CLIs.
    list = o.engines;
    for (const k of Object.keys(lastStatus)) delete lastStatus[k], delete statusAt[k];
    known.clear(), triedAt.clear();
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
  if (bad(s)) noteStatus(e.id, (s = await e.probe(true).catch((x) => ({ installed: true, flaky: true, error: (x as Error).message }))));
  else void engineStatus().catch(() => {});
  return bad(s) ? s!.error ?? `${e.name} can't be used on the server.` : null;
}

/** Each CLI's status, for the apps. One that was fine isn't asked again for ten minutes. A CLI that's slow to answer shows what it said last time (or "checking"). */
export async function engineStatus(): Promise<({ id: EngineId; name: string } & EngineStatus)[]> {
  return Promise.all(
    engines().map(async (e) => {
      const had = lastStatus[e.id];
      if (had && !had.error && Date.now() - (statusAt[e.id] ?? 0) < 10 * 60_000) return { id: e.id, name: e.name, ...had };
      const job = (statusJobs[e.id] ??= e.probe().catch((x) => ({ installed: false, error: (x as Error).message })).finally(() => delete statusJobs[e.id]));
      const s = await soon(job.then((v) => (noteStatus(e.id, v), v)), 2500, lastStatus[e.id] ?? { installed: false, flaky: true, error: "Still checking…" });
      return { id: e.id, name: e.name, ...s };
    }),
  );
}
export function noteStatus(id: EngineId, s: EngineStatus) {
  (lastStatus[id] = s), (statusAt[id] = Date.now());
  // An updated CLI may have other models.
  const e = engine(id), had = e && saved(e);
  if (had?.version && s.version && !s.error && had.version !== s.version) void refreshModels(e!).catch(() => {});
}
const statusAt: Record<string, number> = {};
const statusJobs: Record<string, Promise<EngineStatus>> = {};
const lastStatus: Record<string, EngineStatus> = {};

// ---- Each CLI's models ----
// A CLI takes seconds to say what it offers, so its answer is kept in the database, and opening Settings, checking a
// model or answering a message never asks it. It's asked when there's no list yet, when its version changed, and when
// the user wants it: Check in Settings, or "refresh the Claude models" in a chat.

type Saved = { version?: string; at: number; list: EngineModel[] };
export type ModelStore = { get: (id: EngineId) => string | null; set: (id: EngineId, json: string) => void; changed: () => void };
let store: ModelStore | undefined;
const known = new Map<EngineId, Saved>(), asking = new Map<EngineId, Promise<EngineModel[] | null>>(), triedAt = new Map<EngineId, number>();

function saved(e: Engine): Saved | undefined {
  if (!known.has(e.id))
    try {
      const s = JSON.parse(store?.get(e.id) ?? "null");
      if (Array.isArray(s?.list) && s.list.length) known.set(e.id, s);
    } catch {}
  return known.get(e.id);
}
/** When a CLI's list was last read. */
export const modelsReadAt = (e: Engine) => saved(e)?.at;

/** Asks a CLI for its models and keeps the answer. Null when it didn't give any: the list from before stays. */
export function refreshModels(e: Engine): Promise<EngineModel[] | null> {
  const going = asking.get(e.id);
  if (going) return going;
  triedAt.set(e.id, Date.now());
  const job = (async () => {
    const list = await e.models().catch(() => []);
    if (!list.length || engine(e.id) !== e) return null;
    const before = saved(e), now: Saved = { version: lastStatus[e.id]?.version, at: Date.now(), list };
    known.set(e.id, now);
    store?.set(e.id, JSON.stringify(now));
    if (JSON.stringify(before?.list) !== JSON.stringify(list)) store?.changed();
    return list;
  })().finally(() => asking.delete(e.id));
  asking.set(e.id, job);
  return job;
}

/** A CLI's models from the kept list; only without one is the CLI asked (once a minute at most). */
export async function modelsOf(e: Engine): Promise<EngineModel[]> {
  if (engine(e.id) !== e) return e.models(); // a test's own engine
  const had = saved(e);
  if (had) return had.list;
  const list = asking.has(e.id) || Date.now() - (triedAt.get(e.id) ?? 0) > 60_000 ? await refreshModels(e) : null;
  return list ?? e.fallback ?? [];
}

/** Models of the CLIs that can be used, with their namespaced ids ("claude-code:opus"). OpenCode's are OpenCode Go's own
 *  list, which providers.ts already has. A first list that takes longer than a few seconds comes with store.changed(). */
export async function agentModels(): Promise<(EngineModel & { provider: EngineId })[]> {
  const out = await Promise.all(
    engines()
      .filter((e) => e.id !== "opencode")
      .map((e) => soon((async () => {
        if (!lastStatus[e.id] && !saved(e)) await e.probe().then((v) => noteStatus(e.id, v), () => {});
        const s = lastStatus[e.id];
        if (s && (!s.installed || (s.error && !s.flaky))) return [];
        return (await modelsOf(e)).map((m) => ({ ...m, id: `${e.id}:${m.id}`, provider: e.id }));
      })(), 3000, [])),
  );
  return out.flat();
}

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
