import { expect, test } from "bun:test";
import { askPhone, phone } from "./phone";
import { events } from "./tasks";

test("a phone request round-trips over events, and fails fast with no phone", async () => {
  await expect(askPhone("contacts", {})).rejects.toThrow("isn't connected");
  const detach = phone.attach();
  const off = events.on((e) => {
    if (e.type === "phone_request") phone.answer(e.id, e.op === "contacts" ? { result: [{ name: "Ana" }] } : { error: "nope" });
  });
  expect(await askPhone("contacts", { query: "a" })).toEqual([{ name: "Ana" }]);
  await expect(askPhone("otp", {})).rejects.toThrow("nope");
  expect(phone.answer("gone", { result: 1 })).toBe(false);
  off();
  detach();
  detach(); // twice is harmless
  expect(phone.connected()).toBe(false);
});
