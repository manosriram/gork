// OpenAI-compatible chat completions with streaming + tool calls. Plain fetch: no SDK needed for one endpoint.

export type ToolCall = { id: string; name: string; arguments: string };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Tool = { type: "function"; function: { name: string; description: string; parameters: object } };
/** `session` is a stable id per conversation; OpenCode Go requires it (x-opencode-session) for routing and caching. */
export type ModelConfig = { baseUrl: string; apiKey: string; model: string; session?: string };
export type ChatEvent = { text: string } | { toolCalls: ToolCall[] };
export type ChatFn = (cfg: ModelConfig, messages: ChatMessage[], tools?: Tool[], signal?: AbortSignal) => AsyncGenerator<ChatEvent>;

/** A provider error that retrying won't fix (bad key, unknown model, bad request). */
export class ModelError extends Error {
  constructor(public status: number, body: string) {
    super(
      status === 401 || status === 403
        ? `The model provider rejected the API key (${status}). Check it in Settings.`
        : status === 404
          ? `The model provider doesn't know this model or URL (404). Check them in Settings.`
          : `The model provider refused the request (${status}): ${body.slice(0, 300)}`,
    );
  }
}

export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Streams a completion. Network failures, 429s and 5xx are retried with backoff before giving up. */
export const streamChat: ChatFn = async function* (cfg, messages, tools, signal) {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(cfg.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          "user-agent": "gork/0.1",
          ...(cfg.session ? { "x-opencode-session": cfg.session } : {}),
        },
        body: JSON.stringify({ model: cfg.model, messages, stream: true, ...(tools?.length ? { tools } : {}) }),
        signal,
      });
    } catch (e) {
      if (signal?.aborted || attempt >= RETRY_DELAYS.length) throw new Error(`Couldn't reach the model provider: ${(e as Error).message}`);
      await sleep(RETRY_DELAYS[attempt]);
      continue;
    }
    if (res.ok && res.body) {
      yield* parseSse(res.body);
      return;
    }
    const body = await res.text().catch(() => "");
    const transient = res.status === 429 || res.status >= 500;
    if (!transient) throw new ModelError(res.status, body);
    if (attempt >= RETRY_DELAYS.length) throw new Error(`The model provider is having trouble (${res.status}) and didn't recover after several tries.`);
    const retryAfter = Number(res.headers.get("retry-after"));
    await sleep(retryAfter > 0 ? Math.min(retryAfter * 1000, 60_000) : RETRY_DELAYS[attempt]);
  }
};

// Turns an OpenAI-style SSE stream into text events, then one toolCalls event (if any) at the end.
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const decoder = new TextDecoder();
  const calls: ToolCall[] = []; // tool call pieces arrive spread over many chunks, keyed by index
  let buf = "";
  outer: for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") break outer;
      let json: any;
      try {
        json = JSON.parse(data);
      } catch {
        continue; // ignore keep-alives / partial junk
      }
      if (json.error) throw new Error(json.error.message ?? JSON.stringify(json.error));
      const delta = json.choices?.[0]?.delta;
      if (delta?.content) yield { text: delta.content };
      for (const tc of delta?.tool_calls ?? []) {
        const c = (calls[tc.index ?? 0] ??= { id: "", name: "", arguments: "" });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name += tc.function.name;
        if (tc.function?.arguments) c.arguments += tc.function.arguments;
      }
    }
  }
  const done = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  if (done.length) yield { toolCalls: done };
}
