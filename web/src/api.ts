/** Calls the server. Throws an Error with the server's own words when it says no. */
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const r = await fetch(`/api${path}`, { method, headers: body && !form ? { "content-type": "application/json" } : undefined, body: body === undefined ? undefined : form ? body : JSON.stringify(body) }).catch(() => {
    throw new Error("Can't reach Gork. Is the server on?");
  });
  if (!r.ok) throw await problem(r);
  return r.json();
}

async function problem(r: Response) {
  const j = await r.json().catch(() => null);
  return new Error(j?.error ?? `Gork answered ${r.status}`);
}

/** Reads a server-sent stream, event by event, until it ends or `signal` stops it. */
export async function stream(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal }, on: (e: any) => void): Promise<void> {
  const r = await fetch(`/api${path}`, { method: o.method ?? "GET", headers: o.body ? { "content-type": "application/json" } : undefined, body: o.body ? JSON.stringify(o.body) : undefined, signal: o.signal });
  if (!r.ok) throw await problem(r);
  const read = r.body!.getReader(), dec = new TextDecoder();
  const parse = sse(on);
  for (;;) {
    const { done, value } = await read.read();
    if (done) return;
    parse(dec.decode(value, { stream: true }));
  }
}

/** Feeds text in as it arrives, and calls `on` with each whole event's data. */
export function sse(on: (e: any) => void) {
  let buf = "";
  return (text: string) => {
    buf += text;
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
      const data = buf.slice(0, i).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      if (data) on(JSON.parse(data));
    }
  };
}
