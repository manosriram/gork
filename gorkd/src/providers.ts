import type { Db } from "./db";
import { engine, parseModel } from "./agents/registry";

/** `api`: how gorkd talks to it, chat completions or OpenAI Responses. */
/** `vision`: it takes pictures as input. */
export type ModelInfo = { id: string; name: string; api: "chat" | "responses"; vision?: boolean };
type Provider = { id: string; name: string; baseUrl: string; modelsUrl: string; defaultModel: string };

// Only OpenCode Go for now. Its model list is public; inference needs a Go subscription key.
export const PROVIDERS: Provider[] = [
  {
    id: "opencode-go",
    name: "OpenCode Go",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    modelsUrl: "https://opencode.ai/zen/go/v1/models",
    defaultModel: "deepseek-v4.1-flash",
  },
];

/** Incognito chats always use OpenCode Go's Grok, whatever model the bot is set to. */
export const INCOGNITO_MODEL = "grok-4.7";

export const provider = (id: string | null) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

/** Where requests go. GORK_MODEL_BASE_URL overrides it for local testing against a fake server. */
export const baseUrl = (p: Provider) => process.env.GORK_MODEL_BASE_URL ?? p.baseUrl;

const TTL = 60 * 60 * 1000;
const cache = new Map<string, { at: number; models: ModelInfo[] }>();

/**
 * Chat models that support tools over an API gorkd speaks: OpenAI chat completions (preferred) or OpenAI Responses.
 * Refreshed hourly in the background: a caller only waits for the network when there's no list at all, so a turn
 * never sits behind this fetch. The last good list is kept in the db so the app works while the endpoint is down.
 */
export async function listModels(db: Db, p: Provider): Promise<ModelInfo[]> {
  const hit = cache.get(p.id);
  if (hit && Date.now() - hit.at < TTL) return hit.models;
  const saved = hit?.models ?? db.getSetting(`models:${p.id}`);
  if (saved) {
    void fetchModels(db, p).catch(() => {});
    return typeof saved === "string" ? (JSON.parse(saved) as ModelInfo[]).map((m) => ({ ...m, api: m.api ?? "chat" })) : saved; // lists saved before Responses support had no api
  }
  return fetchModels(db, p);
}

const inflight = new Map<string, Promise<ModelInfo[]>>();
function fetchModels(db: Db, p: Provider): Promise<ModelInfo[]> {
  const running = inflight.get(p.id);
  if (running) return running;
  const job = loadModels(db, p).finally(() => inflight.delete(p.id));
  inflight.set(p.id, job);
  return job;
}

async function loadModels(db: Db, p: Provider): Promise<ModelInfo[]> {
  const key = `models:${p.id}`;
  try {
    const res = await fetch(process.env.GORK_MODELS_URL ?? p.modelsUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: any[] };
    const models = (json.data ?? [])
      .filter((m) => m.type === "chat" && m.capabilities?.tools?.supported && (m.api?.["chat-completions"] || m.api?.responses) && !m.deprecated)
      .map((m): ModelInfo => ({ id: String(m.id), name: String(m.name ?? m.id), api: m.api["chat-completions"] ? "chat" : "responses", vision: (m.modalities?.input ?? []).some((x: unknown) => /^image/.test(String(x))) }));
    if (!models.length) throw new Error("no usable models in the list");
    cache.set(p.id, { at: Date.now(), models });
    db.setSetting(key, JSON.stringify(models));
    return models;
  } catch (e) {
    const saved = db.getSetting(key);
    if (saved) return (JSON.parse(saved) as ModelInfo[]).map((m) => ({ ...m, api: m.api ?? "chat" })); // lists saved before Responses support
    throw new Error(`Couldn't load ${p.name}'s model list: ${(e as Error).message}`);
  }
}

export function clearModelCache() {
  cache.clear();
}

/** Returns an error message if `model` isn't offered by the current provider, or by the agent CLI it names
 *  ("claude-code:opus", "agy:gemini-4-neon-high"). */
export async function checkModel(db: Db, model: string): Promise<string | null> {
  const { cli, id } = parseModel(model);
  if (cli) {
    const e = engine(cli)!;
    const s = await e.probe();
    if (!s.installed || s.error) return s.error ?? `${e.name} isn't installed on the server.`;
    const list = await e.models().catch(() => []);
    return !list.length || list.some((m) => m.id === id) ? null : `${e.name} doesn't offer "${id}". Pick one from the list.`;
  }
  const p = provider(db.getSetting("provider"));
  try {
    const models = await listModels(db, p);
    return models.some((m) => m.id === model) ? null : `${p.name} doesn't offer "${model}". Pick one from the list.`;
  } catch (e) {
    return (e as Error).message;
  }
}
