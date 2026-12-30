import type { Tool } from "../types";

// ---- Gork's tools as an MCP server, for agent CLIs. Stateless JSON-RPC over HTTP, like mcp.ts on the client side. ----
// Each agent session has a token in its URL (/mcp/<token>). The token maps to the turn running in that session: its
// tools and how to run one. Between turns the tools are still listed (a CLI may list them early), but calls fail.

export type ToolResult = { text: string; images?: string[]; error?: boolean };
export type Toolbox = { tools: Tool[]; call: (name: string, args: string) => Promise<ToolResult> };

type Entry = { tools: Tool[]; box?: Toolbox };
const tokens = new Map<string, Entry>();

/** The token for a Gork session, made on first use. */
export function tokenFor(key: string): string {
  const t = keys.get(key);
  if (t) return t;
  const fresh = crypto.randomUUID().replace(/-/g, "");
  keys.set(key, fresh);
  tokens.set(fresh, { tools: [] });
  return fresh;
}
const keys = new Map<string, string>();

/** Points a session's token at the turn now running in it. Returns a function that ends that. */
export function attach(key: string, box: Toolbox): () => void {
  const e = tokens.get(tokenFor(key))!;
  e.tools = box.tools;
  e.box = box;
  return () => {
    if (e.box === box) e.box = undefined;
  };
}

/** Forgets a session's token (the chat was erased). */
export function dropToken(key: string) {
  const t = keys.get(key);
  if (t) tokens.delete(t), keys.delete(key);
}

/** The turn's tools for a session (undefined between turns). */
export const boxOf = (key: string): Toolbox | undefined => tokens.get(keys.get(key) ?? "")?.box;

let base = "";
/** Set once the loopback listener is up: http://127.0.0.1:<port>. */
export function setMcpBase(url: string) {
  base = url.replace(/\/+$/, "");
}
export const mcpUrl = (key: string) => `${base}/mcp/${tokenFor(key)}`;
export const mcpReady = () => !!base;

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

/** POST /mcp/:token. `ip` is the caller's address: only this machine may call (loopback, or `self`, the address the
 *  local listener was given). */
export async function handleMcp(req: Request, token: string, ip: string | undefined, self?: string): Promise<Response> {
  if (!ip || !(LOOPBACK.test(ip) || ip === self || ip === `::ffff:${self}`)) return new Response("Forbidden", { status: 403 });
  const entry = tokens.get(token);
  if (!entry) return new Response("Unknown token", { status: 404 });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } }); // no server-sent stream
  const body = (await req.json().catch(() => null)) as any;
  if (!body) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  const one = async (m: any) => (m && m.id !== undefined && m.id !== null ? answer(entry, m) : null);
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(one))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const r = await one(body);
  return r ? Response.json(r) : new Response(null, { status: 202 }); // a notification
}

async function answer(entry: Entry, m: any): Promise<object> {
  const ok = (result: object) => ({ jsonrpc: "2.0", id: m.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  switch (m.method) {
    case "initialize":
      return ok({ protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "gork", version: "1" }, instructions: "Gork's tools: mail, calendar, browser, phone, tasks, memory and the user's other skills." });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: entry.tools.map(toMcp) });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      if (!entry.box) return ok({ content: [{ type: "text", text: "Error: no reply is running in this chat, so Gork's tools can't be used now." }], isError: true });
      if (!entry.box.tools.some((t) => t.function.name === name)) return ok({ content: [{ type: "text", text: `Error: unknown tool ${name}` }], isError: true });
      const args = JSON.stringify(m.params?.arguments ?? {});
      const r = await entry.box.call(name, args);
      return ok({ content: [{ type: "text", text: r.text }, ...(r.images ?? []).flatMap(image)], ...(r.error ? { isError: true } : {}) });
    }
    case "resources/list":
      return ok({ resources: [] });
    case "prompts/list":
      return ok({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${m.method}`);
  }
}

/** An OpenAI-style function tool as an MCP tool. */
export function toMcp(t: Tool) {
  const schema = t.function.parameters as Record<string, unknown>;
  return { name: t.function.name, description: t.function.description, inputSchema: { type: "object", properties: {}, ...schema } };
}

/** A data: URL as MCP image content. */
function image(url: string) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return m ? [{ type: "image", data: m[2], mimeType: m[1] }] : [];
}
