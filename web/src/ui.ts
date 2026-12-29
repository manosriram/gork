import type { Cli, Model } from "./types";

export type Tone = "teal" | "amber" | "rose" | "mute";
export const cliState = (c: Cli): [Tone, string] =>
  c.installing ? ["mute", "Installing"] : c.status === "healthy" ? ["teal", "Healthy"] : c.status === "needs_auth" ? ["amber", c.id === "opencode" ? "Needs a key" : "Needs sign-in"] : c.status === "degraded" ? ["amber", "Not answering"] : ["rose", "Not installed"];
/** Which CLI runs a model: "claude-code:opus" says so, and OpenCode's go without a prefix. */
export const cliOf = (model: string) => (model.startsWith("claude-code:") ? "claude-code" : model.startsWith("agy:") ? "agy" : "opencode");
export const plainModel = (m: Model | undefined, id: string) => (m?.name ?? id).replace(/^(Claude Code|Antigravity|OpenCode)( Go)?\s*[:·–-]\s*/i, "");

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Without https the clipboard API is off (http://homelab:7777): the old way still works.
    const t = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}
