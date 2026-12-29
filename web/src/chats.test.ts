import { expect, test } from "bun:test";
import { follow, type Live } from "./chats";

test("a reply's events build up what's shown", () => {
  const start: Live = { text: "", steps: [], shell: [], handed: [], tasks: [] };
  const l = [
    { delta: "On " }, { delta: "it." }, { step: { id: "1", label: "Reading", status: "running" } }, { step: { id: "1", label: "Read", status: "done" } },
    { delegate: { id: "d", bot: "mail", task: "x", result: "", status: "working" } }, { delegateDelta: { id: "d", delta: "two " } }, { delegateDelta: { id: "d", delta: "mails" } },
    { shell: { id: "s", command: "ls", reason: "", status: "running" } }, { browser: {} }, { plan: [{ title: "a", status: "doing" }] },
  ].reduce(follow, start);
  expect(l).toMatchObject({ text: "On it.", steps: [{ label: "Read", status: "done" }], handed: [{ result: "two mails" }], shell: [{ id: "s" }], plan: [{ title: "a" }] });
  expect(follow(l, { rewind: "On" }).text).toBe("On");
});
