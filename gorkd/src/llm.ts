import { tokens, type Mark } from "./trace";

// OpenAI-compatible chat completions, or the OpenAI Responses API, with streaming + tool calls. Plain fetch: no SDK.

export type ToolCall = { id: string; name: string; arguments: string };
/** A piece of a user message: text, or a picture as a data: URL (only sent to models that take images). */
export type Part = { type: "text"; text: string } | { type: "image"; url: string };
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Tool = { type: "function"; function: { name: string; description: string; parameters: object } };
/** `session` is a stable id per conversation; OpenCode Go requires it (x-opencode-session) for routing and caching. */
/** `vision`: the model takes pictures (browser_look, attached photos). */
export type ModelConfig = { baseUrl: string; apiKey: string; model: string; session?: string; api?: "chat" | "responses"; mark?: Mark; vision?: boolean };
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
    const mark = cfg.mark ?? (() => {});
    try {
      const body = JSON.stringify(cfg.api === "responses" ? responsesBody(cfg.model, messages, tools, cfg.session) : chatBody(cfg.model, messages, tools, !!cfg.mark));
      const system = messages.filter((m) => m.role === "system").reduce((n, m) => n + String(m.content).length, 0);
      mark("model.send", { model: cfg.model, api: cfg.api ?? "chat", chars: body.length, tokens: tokens(body.length), systemChars: system, messages: messages.length, tools: tools?.length ?? 0, attempt });
      res = await fetch(cfg.baseUrl.replace(/\/+$/, "") + (cfg.api === "responses" ? "/responses" : "/chat/completions"), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
          "user-agent": "Gork/0.1",
          ...(cfg.session ? { "x-opencode-session": cfg.session } : {}),
        },
        body,
        signal,
      });
      mark("model.headers", { status: res.status });
    } catch (e) {
      if (signal?.aborted || attempt >= RETRY_DELAYS.length) throw new Error(`Couldn't reach the model provider: ${(e as Error).message}`);
      await sleep(RETRY_DELAYS[attempt]);
      continue;
    }
    if (res.ok && res.body) {
      yield* parseSse(res.body, mark);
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
 *  on simple tool steps) and the first token comes no sooner. GPT models think at low effort: their default spent up to
 *  ~500 reasoning tokens (~4 s) before a one-line mail answer. Other models are sent nothing extra. */
const GPT = /^gpt-/i;
export function chatBody(model: string, messages: ChatMessage[], tools?: Tool[], usage = false) {
  const parts = (c: Part[]) => c.map((p) => (p.type === "text" ? p : { type: "image_url", image_url: { url: p.url } }));
  messages = messages.map((m) => (m.role === "user" && Array.isArray(m.content) ? ({ ...m, content: parts(m.content) } as unknown as ChatMessage) : m));
  return { model, messages, stream: true, ...(usage ? { stream_options: { include_usage: true } } : {}), ...(tools?.length ? { tools } : {}), ...(/^deepseek/i.test(model) ? { thinking: { type: "disabled" } } : {}), ...(GPT.test(model) ? { reasoning_effort: "low" } : {}) };
}

/** The same conversation as an OpenAI Responses request: the first system message → instructions, later ones →
 *  developer items where they stand (so the cached prefix stays put), tool calls and results → their own items.
 *  `cacheKey` (the conversation's session id) keeps its requests on the same prompt cache. */
export function responsesBody(model: string, messages: ChatMessage[], tools?: Tool[], cacheKey?: string) {
  const instructions = messages[0]?.role === "system" ? messages[0].content : "";
  const input = messages.flatMap((m, i): object[] => {
    if (m.role === "system") return i === 0 ? [] : [{ role: "developer", content: m.content }];
    if (m.role === "tool") return [{ type: "function_call_output", call_id: m.tool_call_id, output: m.content }];
    if (m.role === "user")
      return [{ role: "user", content: Array.isArray(m.content) ? m.content.map((p) => (p.type === "text" ? { type: "input_text", text: p.text } : { type: "input_image", image_url: p.url })) : m.content }];
    return [
      ...(m.content ? [{ role: "assistant", content: m.content }] : []),
      ...(m.tool_calls ?? []).map((c) => ({ type: "function_call", call_id: c.id, name: c.function.name, arguments: c.function.arguments })),
    ];
  });
  return {
    model, input, stream: true, store: false,
    ...(GPT.test(model) ? { reasoning: { effort: "low" } } : {}),
    ...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
    ...(instructions ? { instructions } : {}),
    ...(tools?.length ? { tools: tools.map((t) => ({ type: "function", name: t.function.name, description: t.function.description, parameters: t.function.parameters })) } : {}),
  };
}

// Turns an OpenAI-style SSE stream (chat completions or Responses) into text events, then one toolCalls event (if any) at the end.
export async function* parseSse(body: ReadableStream<Uint8Array>, mark: Mark = () => {}): AsyncGenerator<ChatEvent> {
  const decoder = new TextDecoder();
  let firstText = true, firstTool = true, firstByte = true;
  const text = () => firstText && ((firstText = false), mark("model.first_text"));
  const tool = () => firstTool && ((firstTool = false), mark("model.first_tool"));
  let usage: any;
  const calls: ToolCall[] = []; // tool call pieces arrive spread over many chunks, keyed by index
  let buf = "";
  outer: for await (const chunk of body) {
    if (firstByte) (firstByte = false), mark("model.first_byte");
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
        if (json.type === "response.output_text.delta" && json.delta) {
          text();
          yield { text: json.delta };
        } else if (json.type === "response.output_item.added" && json.item?.type === "function_call") tool();
        else if (json.type === "response.output_item.done" && json.item?.type === "function_call")
          calls.push({ id: json.item.call_id ?? json.item.id ?? "", name: json.item.name ?? "", arguments: json.item.arguments ?? "" });
        else if (json.type === "response.failed" || json.type === "error")
          throw new Error(json.response?.error?.message ?? json.message ?? "The model failed to answer");
        else if (json.type === "response.completed") {
          usage = json.response?.usage;
          break outer;
        }
        continue;
      }
      if (json.usage) usage = json.usage;
      const delta = json.choices?.[0]?.delta;
      if (delta?.content) {
        text();
        yield { text: delta.content };
      }
      for (const tc of delta?.tool_calls ?? []) {
        tool();
        const c = (calls[tc.index ?? 0] ??= { id: "", name: "", arguments: "" });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name += tc.function.name;
        if (tc.function?.arguments) c.arguments += tc.function.arguments;
      }
    }
  }
  mark("model.end", usage ? {
    input: usage.input_tokens ?? usage.prompt_tokens,
    cached: usage.input_tokens_details?.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0,
    output: usage.output_tokens ?? usage.completion_tokens,
    reasoning: usage.output_tokens_details?.reasoning_tokens ?? usage.completion_tokens_details?.reasoning_tokens ?? 0,
  } : {});
  const done = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  if (done.length) yield { toolCalls: done };
}
