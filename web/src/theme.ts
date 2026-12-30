import { reactive, ref } from "vue";

export type Kind = "light" | "dark";
export type Mode = "auto" | Kind;
/** The themes, each with a light and a dark version; the first is what you get before picking. Plain ones are colours
 *  (themes.css); painted ones also have their own pictures, fonts and shapes (looks/). */
export const THEMES: [id: string, name: string, painted?: true][] = [
  ["cloud", "Cloud"], ["linen", "Linen"], ["sage", "Sage"], ["blush", "Blush"], ["lilac", "Lilac"], ["midnight", "Midnight"],
  ["riso", "Risograph", true], ["clay", "Clay", true], ["paper", "Cut paper", true], ["azulejo", "Azulejo", true], ["banknote", "Banknote", true],
  ["pixel", "Pixel art", true], ["embroidery", "Embroidery", true], ["blueprint", "Blueprint", true], ["linocut", "Linocut", true], ["glass", "Stained glass", true],
];

const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const kindOf = (m: Mode): Kind => (m === "auto" ? (system?.matches ? "dark" : "light") : m);
const saved = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const known = (id?: string | null) => THEMES.find((t) => t[0] === id);
const mode = (["light", "dark"] as const).find((m) => m === saved("theme")) ?? "auto";
// Light and dark used to be picked apart, and four dark ones had names of their own.
const WAS: Record<string, string> = { slate: "cloud", mocha: "linen", forest: "sage", dusk: "lilac" };
/** Migrates a saved choice from the old separate light/dark keys, keeping a non-default pick from the other slot in auto mode. */
export function resolveTheme(mode: Mode, dark: boolean, read: (key: string) => string | null): string {
  const direct = known(read("look"))?.[0];
  if (direct) return direct;
  const was = (k: Kind) => { const v = read(`look-${k}`); return v ? known(WAS[v] ?? v)?.[0] : undefined; };
  const now: Kind = mode === "auto" ? (dark ? "dark" : "light") : mode;
  const cur = was(now), alt = mode === "auto" ? was(now === "dark" ? "light" : "dark") : undefined;
  return (cur && (cur !== THEMES[0][0] || !alt) ? cur : alt) ?? THEMES[0][0];
}
/** This device's choice. */
export const look = reactive({ mode: mode as Mode, theme: resolveTheme(mode, !!system?.matches, saved) });
/** Which of its versions shows now. */
export const kind = ref<Kind>(kindOf(mode));

export function applyTheme(change: Partial<typeof look> = {}, persist = true) {
  Object.assign(look, change);
  if (persist) try { localStorage.setItem("theme", look.mode), localStorage.setItem("look", look.theme); } catch {}
  const root = document.documentElement;
  root.dataset.theme = kind.value = kindOf(look.mode), root.dataset.look = look.theme;
  root.toggleAttribute("data-painted", !!known(look.theme)?.[2]);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", getComputedStyle(root).getPropertyValue("--side").trim()); // the browser's own bar
}
system?.addEventListener("change", () => { if (look.mode === "auto") applyTheme({}, false); });
// Picked in a chat ("make it dark").
if (typeof addEventListener === "function") addEventListener("gork:look", (e) => {
  const d = (e as CustomEvent<{ mode?: string; theme?: string }>).detail;
  applyTheme({ ...(d.mode === "auto" || d.mode === "light" || d.mode === "dark" ? { mode: d.mode } : {}), ...(known(d.theme) ? { theme: d.theme } : {}) });
});
