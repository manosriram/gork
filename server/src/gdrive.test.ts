import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, type Bot, type Db } from "./db";
import { appendRequests, gdriveGuide, gdriveTools, runGdriveTool } from "./gdrive";
import { finishGoogleSignIn, ghttp, googleAccounts, gsecrets, setGoogleClient, startGoogleSignIn } from "./google";
import { fileAt } from "./phone";
import { scripted, type ChatFn } from "./agents/fakes/scripted";
import { createServer } from "./main";
import { approvals } from "./shell";

// Fake keychain, a fake Google sign-in and a fake Drive MCP server. A code of "nodrive…" leaves the Drive box unticked.
const real = { ...ghttp }, realSecrets = { ...gsecrets }, realData = process.env.GORK_DATA;
const FOLDER = "application/vnd.google-apps.folder";
let dir: string;
let db: Db;
let calls: { tool: string; args: any; auth: string }[];
let files: Record<string, any>;
let quota: object;
let rest: { method: string; url: string; body: any; type?: string }[];
let fail: Record<string, () => Response>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gork-gdrive-"));
  process.env.GORK_DATA = dir;
  mkdirSync(join(dir, "files"));
  const store = new Map<string, string>();
  calls = [];
  fail = {};
  rest = [];
  quota = { limit: String(15 * 1024 ** 3), usage: String(6 * 1024 ** 3), usageInDrive: String(2.5 * 1024 ** 3), usageInDriveTrash: String(100 * 1024 ** 2) };
  files = {
    f1: { id: "f1", title: "Lease.pdf", mimeType: "application/pdf", fileSize: "5", parentId: "d1", viewUrl: "https://drive/f1" },
    big: { id: "big", title: "Film.mp4", mimeType: "video/mp4", fileSize: String(60 * 1024 * 1024) },
    doc: { id: "doc", title: "Notes", mimeType: "application/vnd.google-apps.document" },
    d1: { id: "d1", title: "Home", mimeType: FOLDER },
    d2: { id: "d2", title: "Archive", mimeType: FOLDER },
  };
  Object.assign(gsecrets, { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => store.delete(k) });
  ghttp.fetch = async (url: string, init: RequestInit = {}) => {
    if (url.endsWith("/token")) {
      const code = (init.body as URLSearchParams).get("code")!;
      const id = `x.${Buffer.from(JSON.stringify({ email: `${code}@gmail.com` })).toString("base64url")}.y`;
      return Response.json({ access_token: `at-${code}`, refresh_token: "rt", expires_in: 3600, id_token: id, scope: `openid https://www.googleapis.com/auth/calendar${code.startsWith("nodrive") ? "" : " https://www.googleapis.com/auth/drive"}` });
    }
    if (url.includes("/drive/v3/about")) return fail.about ? fail.about() : Response.json({ storageQuota: quota });
    if (!url.includes("drivemcp")) {
      const type = (init.headers as any)["content-type"], method = init.method ?? "GET";
      rest.push({ method, url: decodeURIComponent(url), type, body: type === "application/json" ? JSON.parse(init.body as string) : init.body });
      if (fail.rest) return fail.rest();
      if (method === "DELETE") return new Response(null, { status: 204 });
      if (url.includes("/upload/")) return Response.json({ id: "n1", name: "Trip plan", webViewLink: "https://docs/n1" });
      if (url.includes("fields=title,body")) return Response.json({ title: "Notes", body: { content: [{ endIndex: 1 }, { endIndex: 10 }] } });
      if (url.includes("fields=webViewLink")) return Response.json({ webViewLink: "https://drive/f1/view" });
      if (url.includes("fields=properties.title")) return Response.json({ properties: { title: "Money" }, sheets: [{ properties: { title: "It's 2026" } }, { properties: { title: "Old" } }] });
      if (url.includes("/values/") && method === "GET") return Response.json({ range: "'It''s 2026'!A5:B6", values: [["Rent", "100"], ["Food"]] });
      if (url.includes("/permissions") && method === "GET") return Response.json({ permissions: [{ id: "own", type: "user" }, { id: "anyoneWithLink", type: "anyone" }] });
      return Response.json({ updates: { updatedRange: "Old!A9:B9" }, updatedRange: "Old!A2:B2", updatedCells: 1 });
    }
    expect(url).toBe("https://drivemcp.googleapis.com/mcp/v1self");
    const { name: tool, arguments: args } = JSON.parse(init.body as string).params;
    calls.push({ tool, args, auth: (init.headers as any).authorization });
    if (fail[tool]) return fail[tool]();
    const ok = (structuredContent: object) => Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "{}" }], structuredContent } });
    if (tool === "search_files") return ok({ files: [files.f1], nextPageToken: "more" });
    if (tool === "get_file_metadata") return files[args.fileId] ? ok(files[args.fileId]) : Response.json({ result: { isError: true, content: [{ type: "text", text: "File not found" }] } });
    if (tool === "download_file_content") return ok({ content: Buffer.from("hello").toString("base64") });
    if (tool === "read_file_content") return ok({ fileContent: "Rent is 100" });
    if (tool === "create_file") return ok({ id: "new", title: args.title, mimeType: args.contentMimeType, viewUrl: "https://drive/new" });
    return ok(tool === "update_file" ? files[args.fileId] : {});
  };
  db = openDb(":memory:", { starters: true });
  await setGoogleClient({ client_id: "1-a.apps.googleusercontent.com", client_secret: "s" });
});
afterEach(() => {
  Object.assign(ghttp, real);
  Object.assign(gsecrets, realSecrets);
  if (realData === undefined) delete process.env.GORK_DATA;
  else process.env.GORK_DATA = realData;
  rmSync(dir, { recursive: true, force: true });
});

const connect = async (who: string) => finishGoogleSignIn(db, new URL(await startGoogleSignIn("http://127.0.0.1:1/cb")).searchParams.get("state")!, who);
const run = (name: string, args: object, patch: Partial<Bot> = { auto_mode: true }) =>
  runGdriveTool(db, { ...db.bot("gork")!, ...patch }, { id: "c1", name, arguments: JSON.stringify(args) } as any, 1, () => {});
const answer = async (yes: boolean) => {
  while (!approvals.list().length) await Bun.sleep(2);
  const a = approvals.list()[0];
  approvals.answer(a.id, yes);
  return a.command;
};
const did = (tool: string) => calls.filter((c) => c.tool === tool);

test("only accounts that allowed Drive get the tools; the others keep Calendar and are told how to add it", async () => {
  expect(gdriveGuide(db)).toBeUndefined();
  await connect("nodrive1");
  expect(gdriveTools(db)).toEqual([]);
  expect(gdriveGuide(db)).toContain("sign in with Google again");
  expect(googleAccounts(db)[0]).toEqual({ email: "nodrive1@gmail.com", drive: false });
  await connect("ann");
  expect((gdriveTools(db)[0].function.parameters as any).properties.account.enum).toEqual(["ann@gmail.com"]);
  expect((await run("gdrive_search", { account: "nodrive1@gmail.com", query: "x" })).result).toContain("isn't connected");
});

test("search looks in every account; other calls need to know which", async () => {
  await connect("ann");
  expect((await run("gdrive_read", { file_id: "f1" })).result).toBe("Rent is 100"); // one account: no need to say
  await connect("bob");
  const r = (await run("gdrive_search", { query: "title contains 'lease'" })).result;
  expect(r).toContain("- Lease.pdf [id f1]");
  expect(r).toContain("narrow the search");
  expect(did("search_files").map((c) => c.auth).sort()).toEqual(["Bearer at-ann", "Bearer at-bob"]);
  expect((await run("gdrive_read", { file_id: "f1" })).result).toBe("Error: account is required");
});

test("get copies the bytes into the chat, exports Google files, and refuses big or cut-short ones", async () => {
  await connect("ann");
  const r = await run("gdrive_get", { file_id: "f1" });
  expect(r.files![0].name).toBe("Lease.pdf");
  expect(readFileSync(fileAt(r.files![0].url)!.path, "utf8")).toBe("hello");
  expect(r.result).not.toContain(Buffer.from("hello").toString("base64"));
  expect((await run("gdrive_get", { file_id: "doc", as: "docx" })).files![0].name).toBe("Notes.docx");
  expect(did("download_file_content").at(-1)!.args.exportMimeType).toContain("wordprocessingml");
  const n = did("download_file_content").length;
  expect((await run("gdrive_get", { file_id: "big" })).result).toMatch(/^Error: Film.mp4 is/);
  expect((await run("gdrive_get", { file_id: "d1" })).result).toContain("that's a folder");
  expect(did("download_file_content")).toHaveLength(n);
  files.f1.fileSize = "9";
  expect((await run("gdrive_get", { file_id: "f1" })).result).toContain("only part of Lease.pdf");
});

test("save sends the file unconverted under its own name; a new folder is a folder", async () => {
  await connect("ann");
  writeFileSync(join(dir, "files", "123-bill.pdf"), "pdf!");
  expect((await run("gdrive_save", { link: "/api/files/123-bill.pdf", folder_id: "d1" })).result).toContain("https://drive/new");
  expect(did("create_file")[0].args).toEqual({ title: "bill.pdf", base64Content: Buffer.from("pdf!").toString("base64"), contentMimeType: "application/pdf", disableConversionToGoogleType: true, parentId: "d1" });
  expect((await run("gdrive_save", { link: "/api/files/nope.pdf" })).result).toMatch(/^Error: no file/);
  expect((await run("gdrive_new_folder", { name: "Bills" })).result).toContain("Made the folder: Bills");
});

test("move asks first by name, not id; Auto mode skips that; only folders are targets", async () => {
  await connect("ann");
  const denied = run("gdrive_move", { file_id: "f1", folder_id: "d2", name: "Old lease.pdf" }, { auto_mode: false });
  expect(await answer(false)).toBe("Move Lease.pdf\nFrom: Home\nTo: Archive\nNew name: Old lease.pdf\nGoogle Drive: ann@gmail.com");
  expect((await denied).result).toContain("did not approve");
  expect(did("update_file")).toHaveLength(0);
  expect((await run("gdrive_move", { file_id: "f1", folder_id: "d2" })).result).toBe("Moved Lease.pdf to Archive.");
  expect(did("update_file")[0].args).toEqual({ fileId: "f1", parentId: "d2" });
  expect((await run("gdrive_move", { file_id: "f1", folder_id: "doc" })).result).toContain("isn't a folder");
});

test("delete always asks, even in Auto mode, and says what couldn't be deleted", async () => {
  await connect("ann");
  const denied = run("gdrive_delete", { file_ids: ["f1", "d1"] });
  expect(await answer(false)).toContain("Lease.pdf\nHome (a folder, with everything in it)");
  expect((await denied).result).toContain("did not approve");
  expect(did("trash_file")).toHaveLength(0);
  const yes = run("gdrive_delete", { file_ids: ["f1"] });
  await answer(true);
  expect((await yes).result).toBe("Moved to the trash in Google Drive: Lease.pdf.");
  fail.trash_file = () => Response.json({ result: { isError: true, content: [{ type: "text", text: "Approval needed" }] } });
  const refused = run("gdrive_delete", { file_ids: ["f1"] });
  await answer(true);
  expect((await refused).result).toBe("Error: couldn't delete Lease.pdf: Google Drive: Approval needed. Nothing was deleted.");
});

test("errors reach the bot; a sign-in without the Drive scope turns Drive off for that account only", async () => {
  await connect("ann");
  fail.search_files = () => Response.json({ error: { code: 403, message: "Drive MCP API has not been used in project 1" } }, { status: 403 });
  expect((await run("gdrive_search", { query: "x" })).result).toBe("Error: Google Drive: Drive MCP API has not been used in project 1");
  fail.search_files = () => new Response("<html>", { status: 502 });
  expect((await run("gdrive_search", { query: "x" })).result).toContain("502");
  fail.search_files = () => Response.json({ error: { message: "Request had insufficient authentication scopes." } }, { status: 403 });
  expect((await run("gdrive_search", { query: "x" })).result).toContain("tick the Drive box");
  expect(googleAccounts(db)).toEqual([{ email: "ann@gmail.com", drive: false }]);
});

test("storage: used, total and left for bots and the apps; unlimited, full and failing accounts", async () => {
  await connect("ann");
  await connect("nodrive1");
  expect((await run("gdrive_storage", {})).result).toBe("ann@gmail.com: 6 GB of 15 GB used (40%), 9 GB left. Drive: 2.5 GB, of which trash: 100 MB. The rest is mostly Gmail and Google Photos.");
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0 });
  try {
    const accounts = async () => (await (await fetch(`${srv.url.href}api/google`)).json()).accounts;
    expect(await accounts()).toEqual([{ email: "ann@gmail.com", drive: true, storage: "6 GB of 15 GB used (40%)" }, { email: "nodrive1@gmail.com", drive: false }]);
    fail.about = () => Response.json({ error: { message: "Drive API is off" } }, { status: 403 });
    expect((await accounts())[0]).toEqual({ email: "ann@gmail.com", drive: true });
    expect((await run("gdrive_storage", {})).result).toBe("Error: Google Drive: Drive API is off");
  } finally {
    srv.stop(true);
  }
  delete fail.about;
  quota = { usage: String(3 * 1024 ** 4) };
  expect((await run("gdrive_storage", {})).result).toContain("3 TB used, no limit. Drive");
  quota = { limit: String(15 * 1024 ** 3), usage: String(16 * 1024 ** 3) };
  expect((await run("gdrive_storage", {})).result).toContain("over the limit by 1 GB");
});

test("a plan in Markdown becomes a Google Doc; rows become a Sheet", async () => {
  await connect("ann");
  const r = await run("gdrive_doc_create", { name: "Trip plan", content: "# Day 1\n- Beach 🏖", folder_id: "d1" });
  expect(r.result).toContain("Link for the user: https://docs/n1");
  const parts = (q: any) => q.body.split(`--${q.type.split("boundary=")[1]}`).map((p: string) => p.trim());
  let [, meta, content, end] = parts(rest[0]);
  expect(rest[0].type).toStartWith("multipart/related");
  expect(JSON.parse(meta.split("\r\n\r\n")[1])).toEqual({ name: "Trip plan", mimeType: "application/vnd.google-apps.document", parents: ["d1"] });
  expect(content).toBe("Content-Type: text/markdown; charset=UTF-8\r\n\r\n# Day 1\n- Beach 🏖");
  expect(end).toBe("--");
  await run("gdrive_sheet_create", { name: "Bills", rows: [["What", "Cost"], ['Rent, "May"', 100], [null, "=SUM(B2:B2)"]] });
  [, meta, content] = parts(rest[1]);
  expect(meta).toContain("google-apps.spreadsheet");
  expect(content.split("\r\n\r\n")[1]).toBe('What,Cost\r\n"Rent, ""May""",100\r\n,=SUM(B2:B2)');
  expect((await run("gdrive_sheet_create", { name: "Bad", rows: ["a"] })).result).toMatch(/^Error: rows must be/);
  expect(rest).toHaveLength(2);
});

test("adding to a Doc puts each style on exactly its own text", async () => {
  await connect("ann");
  expect((await run("gdrive_doc_append", { file_id: "doc", content: "hi" })).result).toContain("Added to the end of Notes");
  expect(rest.at(-1)!.url).toEndWith("/documents/doc:batchUpdate");
  for (const end of [2, 10]) {
    const reqs = appendRequests("## Day 🏖\nGo **now** ok\n- one\n- two", end) as any[];
    const text = reqs[0].insertText.text as string;
    expect(text).toBe(`${end > 2 ? "\n" : ""}Day 🏖\nGo now ok\none\ntwo`);
    // Indexes as Docs counts them: the text goes in just before the document's last newline.
    const doc = " ".repeat(end - 1) + text + "\n";
    const at = (key: string) => reqs.slice(4).filter((q) => q[key]).map((q) => doc.slice(q[key].range.startIndex, q[key].range.endIndex));
    expect(at("updateParagraphStyle")).toEqual(["Day 🏖\n"]);
    expect(at("updateTextStyle")).toEqual(["now"]);
    expect(at("createParagraphBullets")).toEqual(["one\n", "two\n"]);
    expect(doc.slice(reqs[1].deleteParagraphBullets.range.startIndex)).toBe("Day 🏖\nGo now ok\none\ntwo\n");
  }
});

test("Sheets: read with row numbers, add rows, and overwriting asks first", async () => {
  await connect("ann");
  files.s1 = { id: "s1", title: "Money", mimeType: "application/vnd.google-apps.spreadsheet" };
  const read = (await run("gdrive_sheet_read", { file_id: "s1" })).result;
  expect(read).toContain("tabs: It's 2026, Old");
  expect(read).toContain("5: Rent | 100\n6: Food");
  expect(rest.at(-1)!.url).toEndWith("/values/'It''s 2026'");
  await run("gdrive_sheet_append", { file_id: "s1", tab: "Old", rows: [["Gas", 20]] });
  expect(rest.at(-1)).toMatchObject({ method: "POST", body: { values: [["Gas", 20]] } });
  expect(rest.at(-1)!.url).toContain("/values/'Old':append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS");
  const denied = run("gdrive_sheet_update", { file_id: "s1", range: "Old!A2:B2", rows: [[null, 5]] }, { auto_mode: false });
  expect(await answer(false)).toContain("Change cells in Money\nCells: Old!A2:B2\nTo:\n(unchanged) | 5");
  expect((await denied).result).toContain("did not approve");
  expect(rest.some((q) => q.method === "PUT")).toBe(false);
  expect((await run("gdrive_sheet_update", { file_id: "s1", range: "Old!A2:B2", rows: [[null, 5]] })).result).toContain("Changed 1 cell(s)");
});

test("a public link always asks, even in Auto mode, is view-only, and can be turned off", async () => {
  await connect("ann");
  const denied = run("gdrive_share", { file_id: "d1" });
  expect(await answer(false)).toContain("Home (a folder, with everything in it, now and later)\nAnyone with the link can view it");
  expect((await denied).result).toContain("did not approve");
  expect(rest).toHaveLength(0);
  const yes = run("gdrive_share", { file_id: "f1" });
  await answer(true);
  expect((await yes).result).toContain("Link: https://drive/f1/view");
  expect(rest[0]).toMatchObject({ method: "POST", body: { type: "anyone", role: "reader" } });
  expect((await run("gdrive_unshare", { file_id: "f1" })).result).toContain("no longer works");
  expect(rest.filter((q) => q.method === "DELETE").map((q) => q.url.split("/permissions/")[1])).toEqual(["anyoneWithLink?supportsAllDrives=true"]); // the owner stays
  fail.rest = () => Response.json({ error: { message: "Sharing outside the organization is off" } }, { status: 403 });
  const blocked = run("gdrive_share", { file_id: "f1" });
  await answer(true);
  expect((await blocked).result).toBe("Error: Google Drive: Sharing outside the organization is off");
});

test("Google Workspace is its own skill: a bot with only Files doesn't get it, and Gork leaves it to the Drive bot", async () => {
  await connect("ann");
  const tools: Record<string, string[]> = {};
  const chat: ChatFn = async function* (_cfg, messages, t) {
    const who = String((messages[0] as { content: string }).content).split(/[ .,]/)[2];
    tools[who] ??= (t ?? []).map((x) => x.function.name);
    yield { text: "ok" };
  };
  process.env.GORK_API_KEY = "test"; // CI has no keychain key
  const srv = createServer(db, { hostname: "127.0.0.1", port: 0, engine: scripted(chat) });
  try {
    const api = (path: string, body: unknown) => fetch(`${srv.url.href}api${path}`, { method: "POST", body: JSON.stringify(body) });
    const ask = async (bot: string) => {
      const convo = await (await api(`/bots/${bot}/conversations`, {})).json();
      await (await api(`/conversations/${convo.id}/messages`, { content: "hi" })).text();
    };
    await ask("gork");
    expect(tools.Gork).toContain("gdrive_search"); // no bot has the skill yet
    delete tools.Gork;
    expect((await api("/bots", { name: "Filer", persona: "You are Filer.", skills: ["files"] })).ok).toBe(true);
    expect((await api("/bots", { name: "Drivey", persona: "You are Drivey.", skills: ["google"] })).ok).toBe(true);
    for (const b of ["gork", "filer", "drivey"]) await ask(b);
    expect(tools.Drivey).toContain("gdrive_search");
    expect(tools.Filer).not.toContain("gdrive_search");
    expect(tools.Gork).not.toContain("gdrive_search");
  } finally {
    delete process.env.GORK_API_KEY;
    srv.stop(true);
  }
});
