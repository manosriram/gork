import { reactive } from "vue";

export type Kind = "light" | "dark";
export type Mode = "auto" | Kind;
/** The themes of each kind (their colours are in themes.css). The first is what you get before picking. */
export const LOOKS: Record<Kind, [id: string, name: string][]> = {
  light: [["cloud", "Cloud"], ["midnight", "Midnight"], ["linen", "Linen"], ["sage", "Sage"], ["blush", "Blush"], ["lilac", "Lilac"]],
  dark: [["slate", "Slate"], ["midnight", "Midnight"], ["forest", "Forest"], ["mocha", "Mocha"], ["dusk", "Dusk"]],
};

const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const read = (key: string, ok: string[]) => { try { const v = localStorage.getItem(key); return v && ok.includes(v) ? v : ok[0]; } catch { return ok[0]; } };
const ids = (k: Kind) => LOOKS[k].map(([id]) => id);
/** This device's choice: which kind, and the theme for each. */
export const look = reactive({ mode: read("theme", ["auto", "light", "dark"]) as Mode, light: read("look-light", ids("light")), dark: read("look-dark", ids("dark")) });

export function applyTheme(change: Partial<typeof look> = {}, persist = true) {
  Object.assign(look, change);
  if (persist) try { localStorage.setItem("theme", look.mode), localStorage.setItem("look-light", look.light), localStorage.setItem("look-dark", look.dark); } catch {}
  const root = document.documentElement, kind: Kind = look.mode === "auto" ? (system?.matches ? "dark" : "light") : look.mode;
  root.dataset.theme = kind, root.dataset.look = look[kind];
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", getComputedStyle(root).getPropertyValue("--side").trim()); // the browser's own bar
}
system?.addEventListener("change", () => { if (look.mode === "auto") applyTheme({}, false); });
// Picked in a chat ("make it dark").
if (typeof addEventListener === "function") addEventListener("gork:look", (e) => {
  const d = (e as CustomEvent<{ mode?: string; light?: string; dark?: string }>).detail, known = (k: Kind) => (d[k] && ids(k).includes(d[k]) ? { [k]: d[k] } : {});
  applyTheme({ ...(d.mode === "auto" || d.mode === "light" || d.mode === "dark" ? { mode: d.mode } : {}), ...known("light"), ...known("dark") });
});
