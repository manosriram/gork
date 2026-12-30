// ---- Remote access over Tailscale: the server also listens on this machine's tailnet address, and lets in only
// devices that belong to the same Tailscale user as this machine (checked per caller with `tailscale whois`). ----

export type Tailnet = { ip: string; userId: number; login: string };

/** Runs the tailscale CLI; swappable in tests. Returns stdout, or null if it failed or isn't installed. */
export let tailscale = async (args: string[]): Promise<string | null> => {
  try {
    // Tailscale's Mac app comes without a command, but its own binary is one.
    const bin = Bun.which("tailscale") ?? (process.platform === "darwin" ? "/Applications/Tailscale.app/Contents/MacOS/Tailscale" : "tailscale");
    const p = Bun.spawn([bin, ...args], { stdout: "pipe", stderr: "ignore", env: { ...process.env, TAILSCALE_BE_CLI: "1" } });
    const out = await new Response(p.stdout).text();
    return (await p.exited) === 0 ? out : null;
  } catch {
    return null;
  }
};
export const setTailscale = (fn: typeof tailscale) => void (tailscale = fn);

/** This machine on the tailnet, or null when Tailscale isn't running here. */
export async function tailnet(): Promise<Tailnet | null> {
  const out = await tailscale(["status", "--json"]);
  if (!out) return null;
  try {
    const j = JSON.parse(out);
    const ip = (j.Self?.TailscaleIPs ?? []).find((a: string) => a.includes("."));
    const userId = j.Self?.UserID;
    if (j.BackendState !== "Running" || !ip || !userId) return null;
    return { ip, userId, login: j.User?.[String(userId)]?.LoginName ?? "" };
  } catch {
    return null;
  }
}

const isLoopback = (ip: string) => ip === "127.0.0.1" || ip === "::1" || ip.startsWith("127.");

// ponytail: 1-minute cache per caller IP; a device moved to another user is let in for at most a minute more.
const seen = new Map<string, { userId: number | null; at: number }>();
const inflight = new Map<string, Promise<number | null>>();

/** Whether a caller may use the server: this machine itself, or a tailnet device owned by the same user. */
export async function allowed(self: Tailnet | null, rawIp: string | undefined): Promise<boolean> {
  if (!rawIp) return false;
  const ip = rawIp.replace(/^::ffff:/, "");
  if (isLoopback(ip)) return true;
  if (!self) return false;
  const hit = seen.get(ip);
  if (hit && Date.now() - hit.at < 60_000) return hit.userId === self.userId;
  let pending = inflight.get(ip);
  if (!pending) {
    pending = (async () => {
      let userId: number | null = null;
      try {
        userId = JSON.parse((await tailscale(["whois", "--json", ip])) ?? "null")?.Node?.User ?? null;
      } catch {}
      seen.set(ip, { userId, at: Date.now() });
      return userId;
    })().finally(() => inflight.delete(ip));
    inflight.set(ip, pending);
  }
  return (await pending) === self.userId;
}
export const clearWhoisCache = () => {
  seen.clear();
  inflight.clear();
};
