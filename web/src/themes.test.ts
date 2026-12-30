import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveTheme, THEMES } from "./theme";

// Every theme stays readable: WCAG AA for text (4.5), and 3 for marks beside a label.
const read = (file: string) => readFileSync(join(import.meta.dir, file), "utf8"), css = read("themes.css");
const block = (selector: string, from = css) => {
  const i = from.indexOf(`${selector}{`);
  expect(i, `${selector} in CSS`).toBeGreaterThanOrEqual(0);
  return from.slice(i + selector.length + 1).split("}")[0];
};
const vars = (selector: string, from = css) => Object.fromEntries([...block(selector, from).matchAll(/--([\w-]+):([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const light = (c: number[]) => c.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
const TEXT = ["ink", "ink2", "ink3", "accent-ink", "teal-ink", "amber-ink", "rose-ink"];

const themes = THEMES.map(([look, , painted]) => ({ look, painted: !!painted }));
test("six plain themes and ten painted ones", () => expect([6, 10]).toEqual([themes.filter((t) => !t.painted).length, themes.filter((t) => t.painted).length]));
test("first-paint boot script matches theme.ts on every theme and migration case", () => {
  expect(read("../index.html")).toContain('<script src="/theme-boot.js"></script>');
  const boot = new Function("localStorage", "matchMedia", "document", read("../public/theme-boot.js"));
  const run = (saved: Record<string, string>, dark: boolean) => {
    const dataset: Record<string, string> = {}, attrs = new Set<string>();
    boot({ getItem: (k: string) => saved[k] ?? null }, () => ({ matches: dark }), { documentElement: { dataset, setAttribute: (a: string) => attrs.add(a) } });
    return { theme: dataset.theme, look: dataset.look, painted: attrs.has("data-painted") };
  };
  for (const [id, , painted] of THEMES) {
    expect(run({ look: id, theme: "light" }, true)).toEqual({ theme: "light", look: id, painted: !!painted });
    expect(run({ look: id, theme: "dark" }, false)).toEqual({ theme: "dark", look: id, painted: !!painted });
  }
  const cases: [Record<string, string>, boolean, "auto" | "light" | "dark", string][] = [
    [{ look: "clay", "look-light": "linen" }, false, "auto", "clay"],
    [{ "look-dark": "forest" }, true, "auto", "sage"],
    [{ "look-light": "cloud", "look-dark": "pixel" }, false, "auto", "pixel"],
    [{ "look-light": "clay", "look-dark": "slate" }, true, "auto", "clay"],
    [{ "look-light": "clay", "look-dark": "forest" }, true, "auto", "sage"],
    [{ theme: "dark", "look-light": "clay", "look-dark": "slate" }, false, "dark", "cloud"],
    [{ "look-light": "unknown" }, false, "auto", "cloud"],
  ];
  for (const [saved, dark, mode, expected] of cases) {
    expect(resolveTheme(mode, dark, (k) => saved[k] ?? null)).toBe(expected);
    expect(run(saved, dark).look).toBe(expected);
  }
});
for (const { look, painted } of themes) for (const kind of ["light", "dark"]) {
  test(`${look} is readable, ${kind}`, () => {
    const file = painted ? read(`looks/${look}.css`) : css, dark = kind === "dark";
    const v = { ...vars(":root"), ...(dark ? vars(":root[data-theme=dark]") : {}), ...vars(`[data-look=${look}]`, file), ...(dark ? vars(`[data-look=${look}][data-theme=dark]`, file) : {}) } as Record<string, string>;
    const color = (name: string): number[] => {
      const mix = /^color-mix\(in srgb,var\(--([\w-]+)\) (\d+)%,var\(--([\w-]+)\)\)$/.exec(v[name]);
      if (!mix) return expect(v[name], name).toMatch(/^#[\da-f]{6}$/), rgb(v[name]);
      const a = color(mix[1]), b = color(mix[3]), p = Number(mix[2]) / 100;
      return a.map((x, i) => x * p + b[i] * (1 - p));
    };
    const low: string[] = [];
    const check = (a: string, b: string, min: number) => {
      const [x, y] = [light(color(a)), light(color(b))].sort((p, q) => q - p), r = (x + 0.05) / (y + 0.05);
      if (r < min) low.push(`${a} on ${b}: ${r.toFixed(2)}`);
    };
    for (const t of TEXT) for (const b of ["canvas", "soft", "raise"]) check(t, b, 4.5);
    check("ink", "canvas", painted ? 5.5 : 10), check("ink", "hover", painted ? 4.5 : 7), check("ink2", "hover", 4.5);
    for (const t of ["accent", "teal", "amber", "rose"]) check(`${t}-ink`, `${t}-bg`, 4.5);
    for (const t of ["ink", "ink2"]) check(t, "accent-bg", 4.5);
    const focus = v.focus ? "focus" : "accent";
    for (const b of ["canvas", "raise"]) check(focus, b, 3);
    if (dark && !painted) { // painted ones are meant to be soft; dim text and faint edges are what makes a dark theme tiring
      for (const b of ["canvas", "soft", "raise"]) check("ink", b, 12), check("ink2", b, 8), check("ink3", b, 6);
      check("side-ink", "side", 15), check("side-ink2", "side", 9), check("side-ink3", "side", 7);
      check("line2", "canvas", 3), check("line", "canvas", 1.4);
    }
    check("on", "accent", 4.5);
    if (!painted || !/\.btn\.ok\{[^}]*color/.test(file)) check("on", "teal", 4.5); // some paint Approve in their own colours
    for (const t of ["side-ink", "side-ink2", "side-ink3"]) check(t, "side", 4.5);
    check("side-ink2", "side-hover", 4.5), check("side-on-ink", "side-on", 4.5);
    for (const t of ["s-teal", "s-amber", "s-rose", "side-focus"]) check(t, "side", 3);
    if (painted) {
      const urls = [...block(dark ? `[data-look=${look}][data-theme=dark]` : `[data-look=${look}]`, file).matchAll(/url\("\.\/(art\/[^"]+)"\)/g)].map((m) => m[1]);
      expect(urls.length, `${look} ${kind} art`).toBeGreaterThan(0);
      for (const u of urls) {
        expect(u).toStartWith(`art/${look}/${kind}/`);
        expect(existsSync(join(import.meta.dir, "looks", u)), u).toBe(true);
      }
    }
    expect(low).toEqual([]);
  });
}
