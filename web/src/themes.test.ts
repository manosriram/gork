import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Every theme stays readable: WCAG AA for text (4.5), and 3 for marks beside a label.
const read = (file: string) => readFileSync(join(import.meta.dir, file), "utf8"), css = read("themes.css"), offered = read("theme.ts");
const vars = (selector: string, from = css) => Object.fromEntries([...from.slice(from.indexOf(`${selector}{`)).split("}")[0].matchAll(/--([\w-]+):([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const light = (c: number[]) => c.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
const TEXT = ["ink", "ink2", "ink3", "accent-ink", "teal-ink", "amber-ink", "rose-ink"];

for (const [kind, block] of [...offered.matchAll(/^  (light|dark): (\[.*\]),$/gm)].map((m) => [m[1], m[2]])) {
  const looks = [...block.matchAll(/\["(\w+)", "[^"]+"(, true)?\]/g)].map((m) => ({ look: m[1], painted: !!m[2] }));
  test(`five plain and five painted ${kind} themes`, () => expect([5, 5]).toEqual([looks.filter((l) => !l.painted).length, looks.filter((l) => l.painted).length]));
  for (const { look, painted } of looks) test(`${look} is readable`, () => {
    const v = { ...vars(":root"), ...(kind === "dark" ? vars(":root[data-theme=dark]") : {}), ...vars(`[data-look=${look}]`, painted ? read(`looks/${look}.css`) : css) } as Record<string, string>;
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
    if (kind === "dark" && !painted) { // painted ones are meant to be soft; dim text and faint edges are what makes a dark theme tiring
      for (const b of ["canvas", "soft", "raise"]) check("ink", b, 12), check("ink2", b, 8), check("ink3", b, 6);
      check("side-ink", "side", 15), check("side-ink2", "side", 9), check("side-ink3", "side", 7);
      check("line2", "canvas", 3), check("line", "canvas", 1.4);
    }
    check("on", "accent", 4.5);
    if (!painted || !/\.btn\.ok\{[^}]*color/.test(read(`looks/${look}.css`))) check("on", "teal", 4.5); // some paint Approve in their own colours
    for (const t of ["side-ink", "side-ink2", "side-ink3"]) check(t, "side", 4.5);
    check("side-ink2", "side-hover", 4.5), check("side-on-ink", "side-on", 4.5);
    for (const t of ["s-teal", "s-amber", "s-rose", "side-focus"]) check(t, "side", 3);
    expect(low).toEqual([]);
  });
}
