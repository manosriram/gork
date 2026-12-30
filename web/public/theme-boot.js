// Sets data-theme, data-look and data-painted before first paint (CSP forbids inline scripts). Kept in sync with src/theme.ts by themes.test.ts.
try {
  const s = localStorage, m = s.getItem("theme");
  const d = m === "dark" || (m !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const k = d ? "dark" : "light", w = { slate: "cloud", mocha: "linen", forest: "sage", dusk: "lilac" };
  const p = new Set(["riso", "clay", "paper", "azulejo", "banknote", "pixel", "embroidery", "blueprint", "linocut", "glass"]);
  const ok = new Set(["cloud", "linen", "sage", "blush", "lilac", "midnight", ...p]);
  const pick = (v) => (v && ok.has(w[v] || v) ? w[v] || v : "");
  const cur = pick(s.getItem("look-" + k)), alt = m !== "light" && m !== "dark" ? pick(s.getItem("look-" + (d ? "light" : "dark"))) : "";
  const direct = s.getItem("look");
  const t = (direct && ok.has(direct) ? direct : "") || (cur && (cur !== "cloud" || !alt) ? cur : alt) || "cloud";
  const r = document.documentElement;
  r.dataset.theme = k, r.dataset.look = t;
  if (p.has(t)) r.setAttribute("data-painted", "");
} catch {}
