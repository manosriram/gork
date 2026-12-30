import { readFileSync } from "node:fs";

// One VERSION file at the repo root is the version of the server and the Android app; the build number
// is the commit count. The binary has both baked in (build.ts).
const read = (p: string) => { try { return readFileSync(new URL(p, import.meta.url), "utf8").trim(); } catch { return ""; } };
const commits = () => { try { return Bun.spawnSync(["git", "rev-list", "--count", "HEAD"], { cwd: import.meta.dir, stderr: "ignore" }).stdout.toString().trim(); } catch { return ""; } };
declare const GORK_VERSION: string | undefined, GORK_BUILD: string | undefined;

export const VERSION = (typeof GORK_VERSION === "string" && GORK_VERSION) || read("../../VERSION") || "dev";
export const BUILD = (typeof GORK_BUILD === "string" && GORK_BUILD) || commits() || "?";
