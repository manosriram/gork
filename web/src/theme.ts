export type Theme = "auto" | "light" | "dark";
const dark = matchMedia("(prefers-color-scheme: dark)");
export const theme = (): Theme => { try { return (localStorage.getItem("theme") as Theme) || "auto"; } catch { return "auto"; } };
export function applyTheme(t = theme()) {
  try { localStorage.setItem("theme", t); } catch {}
  document.documentElement.dataset.theme = t === "auto" ? (dark.matches ? "dark" : "light") : t;
}
dark.addEventListener("change", () => applyTheme());
