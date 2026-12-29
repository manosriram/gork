import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import type { Bot } from "./db";
import type { Tool, ToolCall } from "./types";
import { newFile } from "./filetools";
import { fileAt, type FileRef } from "./phone";
import { secrets } from "./secrets";
import { askApproval, type ShellCard } from "./shell";

// ---- Copyparty, the homelab file server: find, list, fetch, save, share, move and delete files. ----
// Settings: "copyparty-url" and "copyparty-pass" in the secrets store. Share links use the same address,
// so they work wherever that address does (the tailnet).

/** Swapped in tests. */
export const driveHttp = { fetch: (url: string, init?: RequestInit) => fetch(url, { ...init, signal: AbortSignal.timeout(60_000) }) };

const MAX_GET = 50 * 1024 * 1024;

async function drive(): Promise<{ url: string; pw: string } | null> {
  const [rawUrl, pw] = await Promise.all([
    process.env.GORK_COPYPARTY_URL ?? secrets.get("copyparty-url").catch(() => null),
    process.env.GORK_COPYPARTY_PASS ?? secrets.get("copyparty-pass").catch(() => null),
  ]);
  const url = (rawUrl ?? "").replace(/\/+$/, "");
  return url && pw ? { url, pw } : null;
}
export const hasDrive = async () => !!(await drive());

/** "docs/bills/" → "docs/bills", each part URL-encoded. */
const clean = (p: unknown) => String(p ?? "").trim().replace(/^\/+|\/+$/g, "");
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");

async function cp(path: string, init: RequestInit = {}): Promise<Response> {
  const cfg = await drive();
  if (!cfg) throw new Error("Copyparty isn't set up: add copyparty-url and copyparty-pass to gorkd's secrets");
  const r = await driveHttp.fetch(`${cfg.url}/${path}`, { ...init, headers: { PW: cfg.pw, ...init.headers } });
  if (r.status === 401 || r.status === 403) throw new Error(`Copyparty said no (${r.status}): ${(await r.text()).trim().slice(0, 200)}`);
  if (!r.ok) throw new Error(`Copyparty answered ${r.status}: ${(await r.text()).trim().slice(0, 200)}`);
  return r;
}

const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString("en-CA"); // YYYY-MM-DD in local time
const tags = (t: Record<string, unknown> = {}) => {
  const s = Object.entries(t).filter(([k, v]) => !k.startsWith(".") && v !== "" && v != null).map(([k, v]) => `${k}: ${v}`).join(", ");
  return s ? ` [${s}]` : "";
};
const quote = (v: unknown) => `"${String(v).replace(/"/g, '\\"')}"`;

export const driveTool: Tool = {
  type: "function",
  function: {
    name: "drive",
    description:
      "The user's file server on the homelab (copyparty), not Google Drive. Top folders: a, backups, docs, fs, fs2, youtube. Paths look like docs/bills/x.pdf.\n" +
      "- search: by name (* is a wildcard), folder, size, date, and music/video tags (artist, album, title, genre, res, .dur)\n" +
      "- list: a folder's files and subfolders\n" +
      "- get: copy a file into the chat (to show, read, email or forward it); gives an /api/files/… link\n" +
      "- save: put a file from the chat (an /api/files/… link) into a folder\n" +
      "- share: a link to a file or folder, optionally expiring and with a password. Links only work on the user's tailnet\n" +
      "- shares: the share links that exist; unshare: remove one by its key\n" +
      "- move: move or rename; delete: delete files (the user is always asked first)",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["search", "list", "get", "save", "share", "shares", "unshare", "move", "delete"] },
        path: { type: "string", description: "list/get/share/move: the file or folder. save: the folder to save into. search: only under this folder" },
        paths: { type: "array", items: { type: "string" }, description: "delete: the files or folders" },
        to: { type: "string", description: "move: the new path (folder/name)" },
        link: { type: "string", description: "save: the /api/files/… link of the file" },
        name: { type: "string", description: "search: file name, * as a wildcard, e.g. *lease*.pdf. save: a new file name" },
        min_mb: { type: "number" },
        max_mb: { type: "number" },
        after: { type: "string", description: "search: changed on or after YYYY-MM-DD" },
        before: { type: "string", description: "search: changed before YYYY-MM-DD" },
        tags: { type: "object", description: "search: tag → value, * wildcards allowed, e.g. {\"artist\": \"*ilaiyaraaja*\"}", additionalProperties: { type: "string" } },
        expires_hours: { type: "number", description: "share: hours until the link stops working; 0 = never (default 24)" },
        password: { type: "string", description: "share: a password for the link" },
        key: { type: "string", description: "unshare: the share's key" },
        limit: { type: "number", description: "search: how many, 1-100 (default 30)" },
      },
      required: ["action"],
    },
  },
};

/** copyparty's search language: `name like *x* and size >= 2 and date >= 2025-01-01 and artist like *y*`. */
export function query(a: any): string {
  const parts: string[] = [];
  if (a.name) parts.push(`name like ${quote(a.name)}`);
  if (clean(a.path)) parts.push(`path like ${quote(clean(a.path) + "*")}`);
  if (a.min_mb) parts.push(`size >= ${Number(a.min_mb)}`);
  if (a.max_mb) parts.push(`size <= ${Number(a.max_mb)}`);
  if (a.after) parts.push(`date >= ${String(a.after).slice(0, 10)}`);
  if (a.before) parts.push(`date < ${String(a.before).slice(0, 10)}`);
  for (const [k, v] of Object.entries(a.tags ?? {})) if (/^\.?[a-z_-]+$/.test(k)) parts.push(`${k} like ${quote(v)}`);
  return parts.join(" and ");
}

type Out = { result: string; card?: ShellCard; files?: FileRef[] };

export async function runDriveTool(bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<Out> {
  let a: any;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  try {
    return await act(bot, call, a, conversationId, card);
  } catch (e) {
    return { result: `Error: ${(e as Error).message}` };
  }
}

async function act(bot: Bot, call: ToolCall, a: any, conversationId: number, card: (c: ShellCard) => void): Promise<Out> {
  const path = clean(a.path);
  // Changes wait for the user, like a shell command; delete always does.
  const confirm = async (command: string, reason: string, always = false): Promise<ShellCard | null> => {
    const c: ShellCard = { id: call.id, kind: "files", command, reason, status: "running" };
    if ((always || !bot.auto_mode) && !(await askApproval(bot, c, conversationId, card))) return null;
    return c;
  };
  const finish = (c: ShellCard, output: string, result: string): Out => {
    const done: ShellCard = { ...c, status: "done", output };
    card(done);
    return { result, card: done };
  };
  const no: Out = { result: "The user did not approve, so nothing changed. Don't retry it." };

  switch (a.action) {
    case "search": {
      const q = query(a);
      if (!q) return { result: "Error: give at least one of name, path, min_mb, max_mb, after, before or tags" };
      const n = Math.min(100, Math.max(1, Number(a.limit) || 30));
      // copyparty stops a search that runs past its --srch-time (45 s by default) and answers 500 OperationalError('interrupted').
      const r = await (await cp("?srch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q, n }) }).catch((e: Error) => {
        if (/interrupted/.test(e.message)) throw new Error(`the file server gave up on that search: it took too long (${q}). Narrow it: search under a folder (path), or use a name without a leading *, then try again.`);
        throw e;
      })).json();
      const hits: { rp: string; sz: number; ts: number; tags?: Record<string, unknown> }[] = r.hits ?? [];
      if (!hits.length) return { result: `Nothing matched (${q}).` };
      const lines = hits.map((h) => `- ${decodeURIComponent(h.rp)} (${mb(h.sz)}, ${day(h.ts)})${tags(h.tags)}`);
      return { result: `${hits.length}${r.trunc ? "+" : ""} found (${q}):\n${lines.join("\n")}${r.trunc ? "\n(more matched: narrow the search)" : ""}` };
    }
    case "list": {
      const r = await (await cp(`${enc(path)}${path ? "/" : ""}?ls`)).json();
      const dirs = (r.dirs ?? []).map((d: any) => `- ${decodeURIComponent(d.href)} (${day(d.ts)})`);
      const files = (r.files ?? []).map((f: any) => `- ${decodeURIComponent(f.href)} (${mb(f.sz)}, ${day(f.ts)})${tags(f.tags)}`);
      const all = [...dirs, ...files];
      return { result: `/${path} has ${dirs.length} folder(s) and ${files.length} file(s):\n${all.slice(0, 200).join("\n")}${all.length > 200 ? `\n… and ${all.length - 200} more` : ""}` };
    }
    case "get": {
      if (!path) return { result: "Error: path is required" };
      const r = await cp(enc(path));
      const size = Number(r.headers.get("content-length") ?? 0);
      if (size > MAX_GET) return { result: `Error: ${basename(path)} is ${mb(size)}; files over ${mb(MAX_GET)} stay on the server. Share a link instead.` };
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > MAX_GET) return { result: `Error: that file is over ${mb(MAX_GET)}. Share a link instead.` };
      const out = newFile(basename(path));
      writeFileSync(out.path, bytes);
      const ref = out.ref();
      return { result: `Copied into the chat: [${ref.name}](${ref.url}) (${mb(ref.size)})`, files: [ref] };
    }
    case "save": {
      const at = fileAt(String(a.link ?? ""));
      if (!at) return { result: `Error: no file "${a.link}": use an /api/files/… link from the chat` };
      if (!path) return { result: "Error: path (the folder to save into) is required" };
      // Stored files are named <time>-<name>; save them as <name>.
      const name = clean(a.name) || basename(at.path).replace(/^\d+-/, "");
      const r = await cp(`${enc(path)}/${encodeURIComponent(name)}`, { method: "PUT", body: readFileSync(at.path) });
      return { result: `Saved to /${path}/${name}${r.status === 201 ? "" : ` (${r.status})`}.` };
    }
    case "share": {
      if (!path) return { result: "Error: path is required" };
      // A folder is shared with a trailing slash: look in its parent to tell.
      const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      const listing = await (await cp(`${enc(parent)}${parent ? "/" : ""}?ls`)).json();
      const leaf = basename(path);
      const isDir = (listing.dirs ?? []).some((d: any) => decodeURIComponent(d.href).replace(/\/$/, "") === leaf);
      if (!isDir && !(listing.files ?? []).some((f: any) => decodeURIComponent(f.href) === leaf)) return { result: `Error: /${path} doesn't exist` };
      const hours = a.expires_hours === undefined ? 24 : Number(a.expires_hours);
      if (!Number.isFinite(hours) || hours < 0 || (hours > 0 && hours < 1 / 60)) throw new Error("expires_hours must be 0 (never expires) or a finite duration of at least one minute");
      const minutes = hours === 0 ? 0 : Math.ceil(hours * 60);
      if (!Number.isSafeInteger(minutes)) throw new Error("expires_hours is too large");
      const key = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const body = { k: key, vp: [`/${path}${isDir ? "/" : ""}`], pw: a.password ? String(a.password) : "", exp: minutes ? String(minutes) : "", perms: ["read", "get"] };
      const text = await (await cp("?share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).text();
      const link = text.match(/https?:\/\/\S+/)?.[0];
      if (!link) return { result: `Error: copyparty didn't give a link: ${text.slice(0, 200)}` };
      const expiry = minutes ? `stops working in ${minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`}` : "never expires";
      return { result: `Link: ${link} (key ${key}; ${expiry}${a.password ? "; needs the password" : ""}; works on the tailnet only)` };
    }
    case "shares": {
      const html = await (await cp("?shares")).text();
      const rows = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((t) => t[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));
      // Columns: key, delete, password, folder, perms, files ("---" for a whole folder), owner, created, expires, minutes left, hours left.
      const shares = rows.filter((r) => r.length >= 11).map((r) => {
        const at = `/${r[3].replace(/^\//, "")}${r[5] && r[5] !== "---" ? `/${r[5]}` : "/"}`;
        return `- ${r[0].replace(/^qr\s+/, "")}: ${at}${r[2] === "yes" ? ", password" : ""}, ${r[10] === "inf" ? "never expires" : r[10] === "dead" ? "expired" : `${r[10]} h left`}`;
      });
      return { result: shares.length ? `${shares.length} share(s):\n${shares.join("\n")}` : "No share links." };
    }
    case "unshare": {
      const key = String(a.key ?? "").trim();
      if (!/^[\w-]+$/.test(key)) return { result: "Error: key is required (from share or shares)" };
      const c = await confirm(`Remove share link ${key}`, "Stop a share link working");
      if (!c) return no;
      await cp(`?eshare=rm&skey=${key}`, { method: "POST", redirect: "manual" }).catch((e) => {
        if (!/answered 30\d/.test(e.message)) throw e;
      });
      return finish(c, "Removed", `Share ${key} removed.`);
    }
    case "move": {
      const to = clean(a.to);
      if (!path || !to) return { result: "Error: path and to are required" };
      const c = await confirm(`Move /${path}\nTo: /${to}`, "Move or rename a file on the file server");
      if (!c) return no;
      await cp(`${enc(path)}?move=${encodeURIComponent("/" + to)}`, { method: "POST" });
      return finish(c, "Moved", `Moved /${path} to /${to}.`);
    }
    case "delete": {
      const paths = (Array.isArray(a.paths) ? a.paths : [a.path]).map(clean).filter(Boolean);
      if (!paths.length) return { result: "Error: paths is required" };
      const c = await confirm(`Delete:\n${paths.map((p: string) => `/${p}`).join("\n")}`, `Delete ${paths.length > 1 ? `${paths.length} items` : "a file"} from the file server`, true);
      if (!c) return no;
      const text = await (await cp("?delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(paths.map((p: string) => `/${p}`)) })).text();
      return finish(c, "Deleted", `Deleted. Copyparty said: ${text.trim().slice(0, 300)}`);
    }
  }
  return { result: "Error: action must be search, list, get, save, share, shares, unshare, move or delete" };
}
