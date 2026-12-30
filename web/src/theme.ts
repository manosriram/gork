import { ref } from "vue";

export type Theme = "light" | "dark";
const is = (t: unknown): t is Theme => t === "light" || t === "dark";
const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
/** What this browser was set to, if anything: until then it's the device's own. */
const picked = () => { try { const t = localStorage.getItem("theme"); return is(t) ? t : null; } catch { return null; } };
const device = (): Theme => (system?.matches ? "dark" : "light");

/** Light or dark, on this device (the colours are in themes.css). */
export const theme = ref<Theme>(picked() ?? device());

export function showTheme(t = theme.value) {
  theme.value = t;
  const root = document.documentElement;
  root.dataset.theme = t;
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", getComputedStyle(root).getPropertyValue("--side").trim()); // the browser's own bar
}
export function pickTheme(t: Theme) {
  try { localStorage.setItem("theme", t); } catch {}
  showTheme(t);
}
system?.addEventListener("change", () => { if (!picked()) showTheme(device()); });
// Picked in a chat ("make it dark").
if (typeof addEventListener === "function") addEventListener("gork:theme", (e) => { const t = (e as CustomEvent<unknown>).detail; if (is(t)) pickTheme(t); });
