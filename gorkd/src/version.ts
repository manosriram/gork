import { readFileSync } from "node:fs";

// One VERSION file at the repo root is the version of gorkd, the Mac app and the Android app; the build number
// is the commit count. `make deploy` puts VERSION and BUILD next to src/ on the server, which has no git.
const read = (p: string) => { try { return readFileSync(new URL(p, import.meta.url), "utf8").trim(); } catch { return ""; } };
const commits = () => Bun.spawnSync(["git", "rev-list", "--count", "HEAD"], { cwd: import.meta.dir, stderr: "ignore" }).stdout.toString().trim();

export const VERSION = read("../../VERSION") || read("../VERSION") || "dev";
export const BUILD = read("../BUILD") || commits() || "?";
