import { existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

// ---- The web UI (../../web), served from its built files ----

/** Where the built page is: next to src when installed, or the repo's web/dist. */
const root = () => [process.env.GORK_WEB, join(import.meta.dir, "..", "web"), join(import.meta.dir, "..", "..", "web", "dist")].find((d) => d && existsSync(join(d, "index.html")));

const HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

/** A built file, or the page itself for any of its own addresses (/job/12). */
export function webUi(req: Request): Response {
  if (req.method !== "GET" && req.method !== "HEAD") return Response.json({ error: "Not found" }, { status: 404 });
  const dir = root();
  if (!dir) return new Response("Gork is running, but its web page isn't built. Run: cd web && bun install && bun run build", { status: 503, headers: HEADERS });
  let path: string;
  try {
    path = normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^(\.\.(\/|$))+/, "");
  } catch {
    path = "/";
  }
  const file = join(dir, path);
  if (extname(path) && file.startsWith(dir + "/")) {
    if (!existsSync(file) || !statSync(file).isFile()) return new Response("Not found", { status: 404, headers: HEADERS });
    return new Response(Bun.file(file), { headers: { ...HEADERS, "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" } });
  }
  return new Response(Bun.file(join(dir, "index.html")), { headers: { ...HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}
