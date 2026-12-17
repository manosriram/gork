import { readFileSync } from "node:fs";

// One VERSION file at the repo root is the version of gorkd, the Mac app and the Android app; the build number
// is the commit count. `make deploy` puts VERSION and BUILD next to src/ on the server, which has no git.
const read = (p: string) => { try { return readFileSync(new URL(p, import.meta.url), "utf8").trim(); } catch { return ""; } };
// A compiled binary has no git or source dir (spawn throws): CI bakes both in with --define.
const commits = () => { try { return Bun.spawnSync(["git", "rev-list", "--count", "HEAD"], { cwd: import.meta.dir, stderr: "ignore" }).stdout.toString().trim(); } catch { return ""; } };
declare const GORK_VERSION: string | undefined, GORK_BUILD: string | undefined;

export const VERSION = (typeof GORK_VERSION === "string" && GORK_VERSION) || read("../../VERSION") || read("../VERSION") || "dev";
export const BUILD = (typeof GORK_BUILD === "string" && GORK_BUILD) || read("../BUILD") || commits() || "?";
