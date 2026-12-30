import { homedir } from "node:os";
import { join } from "node:path";
import { check } from "./health";
import { cleanEnv, stop } from "./proc";
import { engine } from "./registry";
import type { Engine } from "./types";

// ---- Installing an agent CLI on the server, with its maker's own script ----
// It goes into the home folder of the user the server runs as, where findCli looks: ~/.local/bin, or ~/.opencode/bin.

export const INSTALLERS: Record<Engine["id"], { url: string; args: string[] }> = {
  "claude-code": { url: "https://claude.ai/install.sh", args: [] },
  agy: { url: "https://antigravity.google/cli/install.sh", args: [] },
  opencode: { url: "https://opencode.ai/install", args: ["--no-modify-path"] },
};
/** Swapped in tests. */
export const installConfig = { command: (id: Engine["id"]) => ["bash", "-o", "pipefail", "-c", 'curl -fsSL "$0" | bash -s -- "$@"', INSTALLERS[id].url, ...INSTALLERS[id].args], timeoutMs: 10 * 60_000 };

export type InstallEvent = { line: string } | { done: true; ok: boolean; error?: string };
type Job = { log: InstallEvent[]; listeners: Set<(e: InstallEvent) => void>; over: boolean };
const jobs = new Map<string, Job>();
export const installing = (id: string) => !!jobs.get(id) && !jobs.get(id)!.over;

/** Installs a CLI, or joins the install already going. `on` gets the log so far, then every new line, then `done`.
 *  Returns how to stop listening; the install goes on without listeners. */
export function install(id: Engine["id"], on: (e: InstallEvent) => void): () => void {
  let job = jobs.get(id);
  if (!job || job.over) jobs.set(id, (job = { log: [], listeners: new Set(), over: false })), void run(id, job);
  job.log.forEach(on);
  job.listeners.add(on);
  return () => void job.listeners.delete(on);
}

async function run(id: Engine["id"], job: Job) {
  const emit = (e: InstallEvent) => {
    job.log.push(e);
    if (job.log.length > 2000) job.log.splice(0, 500);
    if ("done" in e) job.over = true;
    job.listeners.forEach((l) => l(e));
  };
  try {
    emit({ line: `Getting ${INSTALLERS[id].url}` });
    // SHELL is left out so the scripts don't touch shell startup files.
    const { SHELL: _, ...env } = cleanEnv({ CI: "1", NO_COLOR: "1", TERM: "dumb" });
    env.PATH = [join(homedir(), ".local", "bin"), join(homedir(), ".opencode", "bin"), env.PATH].filter(Boolean).join(":");
    const p = Bun.spawn(installConfig.command(id), { cwd: homedir(), env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    let late = false;
    const timer = setTimeout(() => ((late = true), stop(p)), installConfig.timeoutMs);
    const said = async (stream: ReadableStream<Uint8Array>) => {
      const dec = new TextDecoder();
      let buf = "";
      const flush = (l: string) => {
        const line = l.split("\r").filter(Boolean).at(-1)?.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trimEnd(); // a progress bar's last state
        if (line?.trim()) emit({ line: line.slice(0, 500) });
      };
      for await (const c of stream) {
        buf += dec.decode(c, { stream: true });
        const parts = buf.split("\n");
        buf = parts.pop()!;
        parts.forEach(flush);
      }
      flush(buf);
    };
    const [code] = await Promise.all([p.exited, said(p.stdout), said(p.stderr)]);
    clearTimeout(timer);
    if (late) return emit({ done: true, ok: false, error: "It took longer than ten minutes, so it was stopped." });
    if (code !== 0) return emit({ done: true, ok: false, error: `The installer stopped with an error (${code}).` });
    const h = await check(engine(id)!, true);
    if (!h.installed) return emit({ done: true, ok: false, error: "The installer finished, but the command isn't where Gork looks for it." });
    emit({ line: `${h.name} ${h.version ?? ""} is installed`.replace("  ", " ") });
    emit({ done: true, ok: true });
  } catch (e) {
    emit({ done: true, ok: false, error: (e as Error).message });
  }
}
