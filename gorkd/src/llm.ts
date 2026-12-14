// OpenAI-compatible chat completions, or the OpenAI Responses API, with streaming + tool calls. Plain fetch: no SDK.

export type ToolCall = { id: string; name: string; arguments: string };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Tool = { type: "function"; function: { name: string; description: string; parameters: object } };
/** `session` is a stable id per conversation; OpenCode Go requires it (x-opencode-session) for routing and caching. */
export type ModelConfig = { baseUrl: string; apiKey: string; model: string; session?: string; api?: "chat" | "responses" };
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
      res = await fetch(cfg.baseUrl.replace(/\/+$/, "") + (cfg.api === "responses" ? "/responses" : "/chat/completions"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          "user-agent": "gork/0.1",
          ...(cfg.session ? { "x-opencode-session": cfg.session } : {}),
        },
        body: JSON.stringify(cfg.api === "responses" ? responsesBody(cfg.model, messages, tools) : chatBody(cfg.model, messages, tools)),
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

/** A chat completions request. DeepSeek's thinking is turned off: it adds up to ~6s a call (100-400 reasoning tokens
 *  on simple tool steps) and the first token comes no sooner; other models are sent nothing extra. */
export function chatBody(model: string, messages: ChatMessage[], tools?: Tool[]) {
  return { model, messages, stream: true, ...(tools?.length ? { tools } : {}), ...(/^deepseek/i.test(model) ? { thinking: { type: "disabled" } } : {}) };
}

/** The same conversation as an OpenAI Responses request: system → instructions, tool calls and results → their own items. */
export function responsesBody(model: string, messages: ChatMessage[], tools?: Tool[]) {
  const instructions = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const input = messages.flatMap((m): object[] => {
    if (m.role === "system") return [];
    if (m.role === "tool") return [{ type: "function_call_output", call_id: m.tool_call_id, output: m.content }];
    if (m.role === "user") return [{ role: "user", content: m.content }];
    return [
      ...(m.content ? [{ role: "assistant", content: m.content }] : []),
      ...(m.tool_calls ?? []).map((c) => ({ type: "function_call", call_id: c.id, name: c.function.name, arguments: c.function.arguments })),
    ];
  });
  return {
    model, input, stream: true, store: false,
    ...(instructions ? { instructions } : {}),
    ...(tools?.length ? { tools: tools.map((t) => ({ type: "function", name: t.function.name, description: t.function.description, parameters: t.function.parameters })) } : {}),
  };
}

// Turns an OpenAI-style SSE stream (chat completions or Responses) into text events, then one toolCalls event (if any) at the end.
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
      // Responses API: text deltas, and each function call whole once its item is done.
      if (typeof json.type === "string") {
        if (json.type === "response.output_text.delta" && json.delta) yield { text: json.delta };
        else if (json.type === "response.output_item.done" && json.item?.type === "function_call")
          calls.push({ id: json.item.call_id ?? json.item.id ?? "", name: json.item.name ?? "", arguments: json.item.arguments ?? "" });
        else if (json.type === "response.failed" || json.type === "error")
          throw new Error(json.response?.error?.message ?? json.message ?? "The model failed to answer");
        else if (json.type === "response.completed") break outer;
        continue;
      }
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
