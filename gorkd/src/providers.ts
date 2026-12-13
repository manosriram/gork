import type { Db } from "./db";

/** `api`: how gorkd talks to it, chat completions or OpenAI Responses. */
export type ModelInfo = { id: string; name: string; api: "chat" | "responses" };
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
export const DEFAULT_PROVIDER = PROVIDERS[0].id;

export const provider = (id: string | null) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

/** Where requests go. GORK_MODEL_BASE_URL overrides it for local testing against a fake server. */
export const baseUrl = (p: Provider) => process.env.GORK_MODEL_BASE_URL ?? p.baseUrl;

const TTL = 60 * 60 * 1000;
const cache = new Map<string, { at: number; models: ModelInfo[] }>();

/**
 * Chat models that support tools over an API gorkd speaks: OpenAI chat completions (preferred) or OpenAI Responses.
 * Cached for an hour; the last good list is kept in the db so the app works while the list endpoint is down.
 */
export async function listModels(db: Db, p: Provider): Promise<ModelInfo[]> {
  const hit = cache.get(p.id);
  if (hit && Date.now() - hit.at < TTL) return hit.models;
  const key = `models:${p.id}`;
  try {
    const res = await fetch(process.env.GORK_MODELS_URL ?? p.modelsUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { data?: any[] };
    const models = (json.data ?? [])
      .filter((m) => m.type === "chat" && m.capabilities?.tools?.supported && (m.api?.["chat-completions"] || m.api?.responses) && !m.deprecated)
      .map((m): ModelInfo => ({ id: String(m.id), name: String(m.name ?? m.id), api: m.api["chat-completions"] ? "chat" : "responses" }));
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
