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

test("phone_file_get copies a file over, gives a link, and serves it at /api/files", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { runPhoneTool } = await import("./phone");
  const dir = mkdtempSync(`${tmpdir()}/gork-files-`);
  const old = process.env.GORK_DATA;
  process.env.GORK_DATA = dir;
  const detach = phone.attach();
  const off = events.on((e) => {
    if (e.type !== "phone_request") return;
    if (e.op === "files") phone.answer(e.id, { result: [{ id: "42", name: "notes.txt", folder: "Download/", mime: "text/plain", size: 5, at: 0 }] });
    if (e.op === "file_get") phone.answer(e.id, { result: { name: "../notes.txt", mime: "text/plain", size: 5, data: Buffer.from("hello").toString("base64") } });
  });
  const bot = { id: "gork", name: "Gork", is_master: true, skills: [] } as any;
  const list = await runPhoneTool(bot, { id: "c1", name: "phone_files", arguments: '{"query":"notes"}' }, 1, () => {});
  expect(list.result).toContain("id 42: Download/notes.txt");
  const got = await runPhoneTool(bot, { id: "c2", name: "phone_file_get", arguments: '{"id":"42"}' }, 1, () => {});
  expect(got.result).toContain("[notes.txt](/api/files/42-notes.txt)"); // the ../ can't climb out of the folder
  expect(got.result).toContain("Contents:\nhello");
  expect(readFileSync(`${dir}/files/42-notes.txt`, "utf8")).toBe("hello");
  off();
  detach();
  process.env.GORK_DATA = old;
  rmSync(dir, { recursive: true, force: true });
});

test("phone_location_reminder asks the user to pick when several places match, and sets one when it's exact", async () => {
  const { runPhoneTool } = await import("./phone");
  const detach = phone.attach();
  const off = events.on((e) => {
    if (e.type !== "phone_request" || e.op !== "geo_add") return;
    const exact = /^\d/.test(e.args.place as string);
    phone.answer(e.id, { result: exact ? { id: "ab12", place: e.args.label, radius: 200 } : { candidates: [{ label: "DMart, Indiranagar", lat: 12.97, lng: 77.64, km_away: 1.2 }, { label: "DMart, HSR", lat: 12.91, lng: 77.63, km_away: 6.8 }] } });
  });
  const bot = { id: "gork", name: "Gork", is_master: true, skills: [] } as any;
  const call = (args: object) => runPhoneTool(bot, { id: "c", name: "phone_location_reminder", arguments: JSON.stringify(args) }, 1, () => {});
  const many = await call({ action: "add", text: "Buy milk", place: "DMart" });
  expect(many.result).toContain("Ask the user which");
  expect(many.result).toContain("DMart, HSR (12.91,77.63), 6.8 km away");
  expect((await call({ action: "add", text: "Buy milk", place: "12.97,77.64", label: "DMart, Indiranagar" })).result).toBe('Set (id ab12): "Buy milk" when within 200 m of DMart, Indiranagar.');
  expect((await call({ action: "add", text: "Buy milk" })).result).toBe("Error: text and place are required");
  off();
  detach();
});

test("phone_location_reminder passes on: leave to the phone", async () => {
  const { runPhoneTool } = await import("./phone");
  const detach = phone.attach();
  let sent: any;
  const off = events.on((e) => { if (e.type === "phone_request") (sent = e.args), phone.answer(e.id, { result: { id: "cd34", place: "Home", radius: 200 } }); });
  const r = await runPhoneTool({ id: "gork", is_master: true, skills: [] } as any, { id: "c", name: "phone_location_reminder", arguments: '{"action":"add","text":"Take the trash out","place":"Home","on":"leave"}' }, 1, () => {});
  expect(sent.on).toBe("leave");
  expect(r.result).toBe('Set (id cd34): "Take the trash out" when leaving Home (200 m around it).');
  off();
  detach();
});
