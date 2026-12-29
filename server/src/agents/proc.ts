import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// ---- Small helpers shared by the engines ----

/** Reads a byte stream as lines of text. */
export async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of stream) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}

/** Keeps the last few KB of a stream (a CLI's stderr), for error messages. */
export function tail(stream: ReadableStream<Uint8Array>): () => string {
  let kept = "";
  void (async () => {
    const dec = new TextDecoder();
    try {
      for await (const c of stream) kept = (kept + dec.decode(c, { stream: true })).slice(-4000);
    } catch {}
  })();
  return () => kept.trim();
}

/** Where a CLI is: an override from the environment, then PATH, then the usual install folders. */
export function findCli(name: string, envVar: string): string | null {
  const own = process.env[envVar];
  if (own) return existsSync(own) ? own : null;
  const onPath = Bun.which(name);
  if (onPath) return onPath;
  for (const dir of [join(homedir(), ".local", "bin"), join(homedir(), `.${name}`, "bin"), "/opt/homebrew/bin", "/usr/local/bin"]) {
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

const versions = new Map<string, { stamp: string; out: string | null }>();
/** `<cli> <args>` output, cached until the binary changes (T3 Code's probe: path + mtime). */
export async function cliOutput(path: string, args: string[], { timeoutMs = 10_000, force = false } = {}): Promise<string | null> {
  let stamp = "";
  try {
    const s = statSync(path);
    stamp = `${s.mtimeMs}:${s.size}`;
  } catch {
    return null;
  }
  const key = `${path} ${args.join(" ")}`;
  const hit = versions.get(key);
  if (hit && hit.stamp === stamp && !force) return hit.out;
  let out: string | null = null;
  try {
    const p = Bun.spawn([path, ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: cleanEnv() });
    const timer = setTimeout(() => p.kill(), timeoutMs);
    const [text, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    clearTimeout(timer);
    out = code === 0 ? text.trim() : null;
  } catch {}
  versions.set(key, { stamp, out });
  return out;
}

/** The server's environment for a child process: without Gork's own secrets and settings, and without what would make a CLI
 *  think it runs inside another agent's session. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(GORK_|CLAUDECODE|CLAUDE_CODE_|AI_AGENT$|AGENT$)/.test(k)) env[k] = v;
  return { ...env, ...extra };
}

/** Stops a child process: TERM, then KILL if it hangs on. */
export function stop(p: { kill: (sig?: number | NodeJS.Signals) => void; exited: Promise<number> }, graceMs = 3000) {
  try {
    p.kill("SIGTERM");
  } catch {}
  const t = setTimeout(() => {
    try {
      p.kill("SIGKILL");
    } catch {}
  }, graceMs);
  void p.exited.finally(() => clearTimeout(t));
}

/** A data: URL split into its type and base64 data. */
export function dataUrl(url: string): { mime: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return m ? { mime: m[1], data: m[2] } : null;
}

/** A short, plain label for a CLI's own tool call. */
export function toolLabel(name: string, input: unknown): { label: string; detail?: string } {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, any>;
  const s = (v: unknown, n = 70) => {
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n - 1) + "…" : t;
  };
  const n = name.toLowerCase();
  if (/bash|shell|command|terminal|run_command/.test(n)) return { label: "Running a command", detail: s(a.command ?? a.CommandLine ?? a.cmd) };
  if (/read/.test(n)) return { label: "Reading a file", detail: s(a.file_path ?? a.path ?? a.Path ?? a.AbsolutePath) };
  if (/write|edit|replace|patch/.test(n)) return { label: "Editing a file", detail: s(a.file_path ?? a.path ?? a.Path ?? a.TargetFile) };
  if (/grep|glob|search|find|list/.test(n)) return { label: "Searching files", detail: s(a.pattern ?? a.query ?? a.Query ?? a.path) };
  if (/fetch|url|browse/.test(n)) return { label: "Reading a web page", detail: s(a.url ?? a.Url) };
  if (/web/.test(n)) return { label: "Searching the web", detail: s(a.query ?? a.Query) };
  return { label: name.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()) };
}
