// Builds Gork into one file: the server, Bun and the built web page (web/dist). `bun build.ts [target] [outfile]`
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const here = import.meta.dir, page = join(here, "../web/dist"), out = resolve(process.argv[3] ?? join(here, "dist/gork")), target = process.argv[2];
const files = readdirSync(page, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
if (!files.includes(join(page, "index.html"))) throw new Error("The web page isn't built: run `make web` first");

// An entry that carries the page's files, and hands them to the server.
mkdirSync(join(here, "dist"), { recursive: true });
const entry = join(here, "dist/entry.ts");
writeFileSync(entry, [
  ...files.map((f, i) => `import f${i} from ${JSON.stringify(f)} with { type: "file" };`),
  `import { start } from "../src/main";`, `import { embed } from "../src/webui";`,
  `embed({ ${files.map((f, i) => `${JSON.stringify(f.slice(page.length))}: f${i} as unknown as string`).join(", ")} });`, "start();",
].join("\n"));

// The build number is the commit count; there's none in a downloaded copy of the source.
const git = existsSync(join(here, "../.git")) && Bun.spawnSync(["git", "rev-list", "--count", "HEAD"], { cwd: here });
// Playwright reads two of its JSON files by their path, which would be this computer's: put them in the binary instead.
let fixed = 0;
const playwright: Bun.BunPlugin = {
  name: "playwright-json",
  setup: (b) => void b.onLoad({ filter: /playwright-core\/lib\/coreBundle\.js$/ }, async ({ path }) => ({
    loader: "js",
    contents: (await Bun.file(path).text()).replace(/require\([\w.]+\.join\(packageRoot, "(package|browsers)\.json"\)\)/g, (_, name) => (fixed++, `require("../${name}.json")`)),
  })),
};
const r = await Bun.build({
  entrypoints: [entry],
  minify: true,
  plugins: [playwright],
  define: { GORK_VERSION: JSON.stringify(readFileSync(join(here, "../VERSION"), "utf8").trim()), GORK_BUILD: JSON.stringify((git && git.stdout.toString().trim()) || "?") },
  compile: { outfile: out, ...(target ? { target: target as Bun.Build.CompileTarget } : {}) },
});
if (!r.success) throw new AggregateError(r.logs, "Build failed");
if (fixed !== 2) throw new Error(`Playwright changed how it finds its files (${fixed} of 2 found): update build.ts, or the binary only runs on this computer`);
console.log(out);
