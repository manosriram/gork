// ---- MCP over HTTP (stateless JSON-RPC), shared by Swiggy and Google Drive. No MCP SDK: it's one POST. ----

let id = 0;

export const mcpPost = (http: (url: string, init: RequestInit) => Promise<Response>, url: string, token: string, method: string, params: object, signal?: AbortSignal) =>
  http(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    signal,
  });

/** The JSON-RPC reply: plain JSON normally; an SSE reply carries it on a data: line. */
export async function mcpReply(r: Response): Promise<any> {
  const text = await r.text();
  return JSON.parse(text.trimStart().startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? "{}"));
}
