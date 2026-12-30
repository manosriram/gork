import { existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

// ---- The web UI (../../web), served from its built files ----

// The binary carries the page: its files by their address (build.ts). From source it's a folder.
let carried: Record<string, string> | undefined;
export const embed = (files: Record<string, string>) => void (carried = files);
const root = () => [process.env.GORK_WEB, join(import.meta.dir, "..", "..", "web", "dist")].find((d) => d && existsSync(join(d, "index.html")));
/** How to find a page file by its address, or undefined when there's no page. */
function pages(): ((path: string) => string | undefined) | undefined {
  if (carried && !process.env.GORK_WEB) return (path) => (Object.hasOwn(carried!, path) ? carried![path] : undefined);
  const dir = root();
  return dir && ((path) => { const f = join(dir, path); return f.startsWith(dir + "/") && existsSync(f) && statSync(f).isFile() ? f : undefined; });
}

const HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

/** A built file, or the page itself for any of its own addresses (/job/12). */
export function webUi(req: Request): Response {
  if (req.method !== "GET" && req.method !== "HEAD") return Response.json({ error: "Not found" }, { status: 404 });
  const find = pages();
  if (!find) return new Response("Gork is running, but its web page isn't built. Run: cd web && bun install && bun run build", { status: 503, headers: HEADERS });
  let path: string;
  try {
    path = normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^(\.\.(\/|$))+/, "");
  } catch {
    path = "/";
  }
  if (extname(path)) {
    const file = find(path);
    if (!file) return new Response("Not found", { status: 404, headers: HEADERS });
    return new Response(Bun.file(file), { headers: { ...HEADERS, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
  }
  return new Response(Bun.file(find("/index.html")!), { headers: { ...HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}
