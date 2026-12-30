import { afterEach, expect, test } from "bun:test";
import { check, clisHealth, forgetHealth, signInCommand } from "./health";
import { install, installConfig, type InstallEvent } from "./install";
import { engineProblem, setupEngines } from "./registry";
import type { Engine, EngineStatus } from "./types";

const fake = (id: Engine["id"], s: () => EngineStatus, on?: () => void): Engine => ({
  id, name: id, probe: async () => (on?.(), s()), models: async () => [], run: async () => ({}), forget: () => {}, erase: async () => {}, shutdown: async () => {},
});
const real = { ...installConfig };
afterEach(() => (setupEngines({ engines: undefined }), forgetHealth(), Object.assign(installConfig, real)));

test("health says what's wrong with each CLI, and asks again only when forced", async () => {
  let asked = 0;
  setupEngines({ engines: [
    fake("claude-code", () => ({ installed: true, signedIn: true, version: "2.1" }), () => asked++),
    fake("agy", () => ({ installed: true, signedIn: false, error: "Not signed in" })),
    fake("opencode", () => ({ installed: false, error: "Not installed" })),
  ] });
  expect((await clisHealth()).map((h) => [h.id, h.status])).toEqual([["claude-code", "healthy"], ["agy", "needs_auth"], ["opencode", "not_installed"]]);
  await clisHealth();
  expect(asked).toBe(1);
  expect((await clisHealth(true))[0]).toMatchObject({ version: "2.1", latencyMs: expect.any(Number), checkedAt: expect.any(Number), error: null });
  expect(asked).toBe(2);
  setupEngines({ engines: [fake("agy", () => ({ installed: true, flaky: true, error: "timed out" }))] });
  expect((await clisHealth(true))[0]).toMatchObject({ status: "degraded", error: "timed out" });
});

test("a message is refused only for a CLI that's missing or signed out, not for a check that failed", async () => {
  let s: EngineStatus = { installed: false, error: "Not installed" };
  const e = fake("agy", () => s);
  setupEngines({ engines: [e] });
  expect(await engineProblem(e)).toBe("Not installed");
  s = { installed: true, signedIn: true };
  expect(await engineProblem(e)).toBeNull(); // a bad answer is asked again, not kept
  s = { installed: true, flaky: true, error: "slow" };
  await check(e, true);
  expect(await engineProblem(e)).toBeNull();
});

test("the sign-in command runs as the server's own user", () => {
  expect(signInCommand("claude-code", "sam", "/home/sam")).toBe("claude auth login");
  expect(signInCommand("agy", "gork", "/opt/gork")).toBe("sudo -u gork -H /opt/gork/.local/bin/agy login --no-browser");
  expect(signInCommand("opencode")).toBeNull();
});

test("an install streams its output, runs once however many watch, and checks the CLI after", async () => {
  let there = false, runs = 0;
  setupEngines({ engines: [fake("agy", () => ({ installed: there, version: "9" }))] });
  process.env.GORK_SECRET_TEST = "hush";
  installConfig.command = () => (runs++, ["bash", "-c", `printf '10%%\\r100%%\\n'; echo "secret=[$GORK_SECRET_TEST]" >&2; sleep 0.2; echo done`]);
  const watch = () => { const log: InstallEvent[] = []; const end = Promise.withResolvers<InstallEvent[]>(); install("agy", (e) => (log.push(e), "done" in e && end.resolve(log))); return end.promise; };
  setTimeout(() => (there = true), 100);
  const [a, b] = await Promise.all([watch(), Bun.sleep(100).then(watch)]);
  delete process.env.GORK_SECRET_TEST;
  expect(runs).toBe(1);
  expect(b).toEqual(a);
  expect(a).toContainEqual({ line: "100%" });
  expect(a).toContainEqual({ line: "secret=[]" }); // Gork's own settings stay out of it
  expect(a.at(-1)).toEqual({ done: true, ok: true });
  installConfig.command = () => ["bash", "-c", "echo nope; exit 3"];
  expect((await watch()).at(-1)).toEqual({ done: true, ok: false, error: "The installer stopped with an error (3)." });
});

test("a CLI that drops slow tool calls gets them in parts, and the call runs once", async () => {
  const { patient } = await import("./turn");
  let runs = 0;
  const box = patient({ tools: [], call: async (name) => (runs++, name === "slow" && (await Bun.sleep(70)), { text: `${name} done` }) }, 30);
  expect(box.tools.map((t) => t.function.name)).toEqual(["still_waiting"]);
  expect((await box.call("quick", "{}")).text).toBe("quick done");
  let r = await box.call("slow", "{}");
  let waits = 0;
  while (r.text.startsWith("Not finished") && ++waits < 10) r = await box.call("still_waiting", JSON.stringify({ id: /"id": "(\d+)"/.exec(r.text)![1] }));
  expect(r.text).toBe("slow done");
  expect(waits).toBeGreaterThan(0);
  expect(runs).toBe(2);
  expect((await box.call("still_waiting", '{"id":"99"}')).error).toBe(true);
});
