import { reactive } from "vue";

export type Kind = "light" | "dark";
export type Mode = "auto" | Kind;
/** The themes of each kind; the first is what you get before picking. Plain ones are colours (themes.css); painted ones
 *  also have their own pictures, fonts and shapes (looks/). */
export const LOOKS: Record<Kind, [id: string, name: string, painted?: true][]> = {
  light: [["cloud", "Cloud"], ["linen", "Linen"], ["sage", "Sage"], ["blush", "Blush"], ["lilac", "Lilac"], ["riso", "Risograph", true], ["clay", "Clay", true], ["paper", "Cut paper", true], ["azulejo", "Azulejo", true], ["banknote", "Banknote", true]],
  dark: [["slate", "Slate"], ["midnight", "Midnight"], ["forest", "Forest"], ["mocha", "Mocha"], ["dusk", "Dusk"], ["pixel", "Pixel art", true], ["embroidery", "Embroidery", true], ["blueprint", "Blueprint", true], ["linocut", "Linocut", true], ["glass", "Stained glass", true]],
};

const system = matchMedia("(prefers-color-scheme: dark)");
const read = (key: string, ok: string[]) => { try { const v = localStorage.getItem(key); return v && ok.includes(v) ? v : ok[0]; } catch { return ok[0]; } };
const ids = (k: Kind) => LOOKS[k].map(([id]) => id);
/** This device's choice: which kind, and the theme for each. */
export const look = reactive({ mode: read("theme", ["auto", "light", "dark"]) as Mode, light: read("look-light", ids("light")), dark: read("look-dark", ids("dark")) });

export function applyTheme(change: Partial<typeof look> = {}) {
  Object.assign(look, change);
  try { localStorage.setItem("theme", look.mode), localStorage.setItem("look-light", look.light), localStorage.setItem("look-dark", look.dark); } catch {}
  const root = document.documentElement, kind: Kind = look.mode === "auto" ? (system.matches ? "dark" : "light") : look.mode;
  root.dataset.theme = kind, root.dataset.look = look[kind];
  root.toggleAttribute("data-painted", !!LOOKS[kind].find(([id]) => id === look[kind])?.[2]);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", getComputedStyle(root).getPropertyValue("--side").trim()); // the browser's own bar
}
system.addEventListener("change", () => applyTheme());
// Picked in a chat ("make it dark").
addEventListener("gork:look", (e) => {
  const d = (e as CustomEvent<{ mode?: string; light?: string; dark?: string }>).detail, known = (k: Kind) => (d[k] && ids(k).includes(d[k]) ? { [k]: d[k] } : {});
  applyTheme({ ...(d.mode === "auto" || d.mode === "light" || d.mode === "dark" ? { mode: d.mode } : {}), ...known("light"), ...known("dark") });
});
