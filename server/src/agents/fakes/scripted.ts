import type { Tool, ToolCall } from "../../types";
import { boxOf, mcpReady, setMcpBase } from "../mcpserve";
import type { Engine } from "../types";

// An engine for tests that runs a script instead of a CLI: a function that gets the chat so far and yields text and
// tool calls, one call per round. Gork's tools run through the same toolbox a CLI reaches over MCP.

type Part = { type: "text"; text: string } | { type: "image"; url: string };
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type ChatFn = (cfg: { model: string }, messages: ChatMessage[], tools?: Tool[], signal?: AbortSignal) => AsyncGenerator<{ text: string } | { toolCalls: ToolCall[] }>;

// What Gork puts before the user's words in a prompt. The script sees each as a system message.
const NOTES = /^(Current time:|The user tagged |You are already working|You were stopped part-way)/;

export function scripted(chat: ChatFn): Engine & { forgotten: string[] } {
  if (!mcpReady()) setMcpBase("http://127.0.0.1:1"); // runTurn without a server: the toolbox is used directly
  const chats = new Map<string, ChatMessage[]>();
  const forgotten: string[] = [];
  return {
    id: "opencode",
    name: "Script",
    forgotten,
    probe: async () => ({ installed: true, signedIn: true, version: "1" }),
    models: async () => [],
    async run(t) {
      if (!t.resume) chats.delete(t.key);
      const log = chats.get(t.key) ?? [];
      chats.set(t.key, log);
      if (t.seed && !log.length) log.push({ role: "system", content: t.seed });
      const parts = t.prompt.split("\n\n");
      while (parts.length > 1 && NOTES.test(parts[0])) log.push({ role: "system", content: parts.shift()! });
      const said = parts.join("\n\n");
      log.push({ role: "user", content: t.images?.length ? [{ type: "text", text: said }, ...t.images.map((url) => ({ type: "image" as const, url }))] : said });
      const resume = `script-${t.key}`;
      try {
        for (let round = 0; ; round++) {
          if (round > 300) throw new Error("the script never ends");
          let text = "";
          const calls: ToolCall[] = [];
          const box = boxOf(t.key);
          for await (const e of chat({ model: t.model }, [{ role: "system", content: t.system }, ...log], box?.tools.length ? box.tools : undefined, t.signal)) {
            if (t.signal.aborted) return { resume, stopped: true };
            if ("text" in e) t.onEvent({ text: (!text && round ? "\n\n" : "") + e.text }), (text += e.text);
            else calls.push(...e.toolCalls);
          }
          log.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
          if (!calls.length) break;
          const results = await Promise.all(calls.map((c) => box!.call(c.name, c.arguments)));
          calls.forEach((c, i) => log.push({ role: "tool", tool_call_id: c.id, content: results[i].text }));
          if (t.signal.aborted) return { resume, stopped: true };
        }
        return { resume };
      } catch (e) {
        return t.signal.aborted ? { resume, stopped: true } : { resume, error: (e as Error).message };
      }
    },
    forget: (key) => void chats.delete(key),
    erase: async (key) => void (chats.delete(key), forgotten.push(key)),
    shutdown: async () => {},
  };
}
