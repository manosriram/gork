import { readFileSync, writeFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { Bot, Db } from "./db";
import type { Tool, ToolCall } from "./types";
import { newFile } from "./filetools";
import { accessToken, driveDenied, ghttp, googleAccounts } from "./google";
import { mcpPost, mcpReply } from "./mcp";
import { fileAt, type FileRef } from "./phone";
import { askApproval, type ShellCard } from "./shell";

// ---- Google Drive through Google's own MCP server, and the plain Google APIs for what it has no tools for:
// storage, public links, and writing Google Docs and Sheets. Sign-in is the Google account from google.ts.
// "v1self" is the endpoint for apps without MCP approval prompts: Gork asks with its own cards.
// File bytes go between Drive and the chat's files here; the model only sees links. ----

const MCP = "https://drivemcp.googleapis.com/mcp/v1self";
const MAX = 50 * 1024 * 1024;
const FOLDER = "application/vnd.google-apps.folder";
const NATIVE = "application/vnd.google-apps.";
const EXPORT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
};

const driveAccounts = (db: Db) => googleAccounts(db).filter((a) => a.drive).map((a) => a.email);

/** For bots with the Google Workspace skill. Undefined when Google isn't connected at all. */
export function gdriveGuide(db: Db): string | undefined {
  const off = googleAccounts(db).filter((a) => !a.drive).map((a) => a.email);
  const on = driveAccounts(db);
  if (!on.length && !off.length) return;
  return [
    on.length ? `Google Drive accounts: ${on.join(", ")}. "Google Drive", "my Drive", Docs, Sheets and Slides mean the gdrive_* tools; the drive tool, if you have it, is the home file server. When it's unclear which one a file is on, look in both if you can.` : "",
    off.length ? `Google Drive isn't allowed yet for ${off.join(", ")}: if the user wants it, tell them to sign in with Google again in Settings › Google on Gork's web page and tick the Drive box.` : "",
  ].filter(Boolean).join("\n");
}

export function gdriveTools(db: Db): Tool[] {
  const accts = driveAccounts(db);
  if (!accts.length) return [];
  const account = { type: "string", enum: accts, description: "Google account" };
  const file_id = { type: "string", description: "The file or folder's id, from gdrive_search or gdrive_recent" };
  const folder_id = { type: "string", description: 'A folder\'s id; "root" is My Drive' };
  const limit = { type: "number", description: "How many, 1-50 (default 20)" };
  const rows = { type: "array", items: { type: "array", items: { type: ["string", "number", "boolean", "null"] } }, description: 'Rows of cells, like [["Rent", 100], ["Total", "=SUM(B1:B1)"]]. Text is read as if typed: dates, amounts and =formulas work' };
  const range = { type: "string", description: "Cells, like Expenses!A2:C10 (without a tab name: the first tab; put quotes around a name with spaces: 'My tab'!A1:B2)" };
  const fn = (name: string, description: string, properties: object, required: string[]): Tool => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
  const one = accts.length > 1 ? ["account"] : [];
  return [
    fn("gdrive_search", `Search Google Drive (all accounts unless one is given), or list a folder. The query joins clauses with and/or/not; strings in single quotes:
- title contains 'lease' · fullText contains 'deposit' · mimeType = 'application/pdf' (also contains 'image/', '${FOLDER}', '${NATIVE}document' / spreadsheet / presentation)
- parentId = 'root' (directly in a folder) · '<folder id>' in ancestors (anywhere under it)
- modifiedTime > '2026-01-01T00:00:00Z' · owner = 'me' · sharedWithMe = true · starred = true · trashed = true`, { account, query: { type: "string" }, newest_first: { type: "boolean", description: "Sort by last change instead of best match" }, limit }, ["query"]),
    fn("gdrive_recent", "The files used most recently in Google Drive.", { account, limit }, []),
    fn("gdrive_storage", "How much Google storage is used and left, the total, and what Drive and its trash take up (all accounts unless one is given).", { account }, []),
    fn("gdrive_read", "The text of a file in Google Drive (Docs, Sheets, Slides, PDFs, Office files, pictures with text).", { account, file_id }, [...one, "file_id"]),
    fn("gdrive_info", "A Google Drive file's details: folder, size, owner, dates and its link for the user.", { account, file_id }, [...one, "file_id"]),
    fn("gdrive_get", "Copy a file from Google Drive into the chat (to show, email, convert or forward it); gives an /api/files/… link. Up to 50 MB.", { account, file_id, as: { type: "string", enum: Object.keys(EXPORT), description: "Only for Google Docs, Sheets and Slides: the format (default: xlsx for Sheets, pdf for the rest)" } }, [...one, "file_id"]),
    fn("gdrive_save", "Save a file from the chat to Google Drive as a new file. Up to 50 MB.", { account, link: { type: "string", description: "The file's /api/files/… link" }, name: { type: "string", description: "A new file name (optional)" }, folder_id }, [...one, "link"]),
    fn("gdrive_new_folder", "Make a folder in Google Drive.", { account, name: { type: "string" }, folder_id }, [...one, "name"]),
    fn("gdrive_copy", "Copy a file within Google Drive.", { account, file_id, name: { type: "string", description: "The copy's name (optional)" }, folder_id }, [...one, "file_id"]),
    fn("gdrive_move", "Move a Google Drive file or folder to another folder, rename it, or both. The user may be asked first.", { account, file_id, folder_id, name: { type: "string", description: "The new name, to rename it" } }, [...one, "file_id"]),
    fn("gdrive_doc_create", "Make a Google Doc from text you write: a plan, notes, a report. Put the whole document in content. Give the user its link.", { account, name: { type: "string", description: "The document's title" }, content: { type: "string", description: "The document, in Markdown: headings, lists, tables, bold and links become real formatting" }, folder_id }, [...one, "name", "content"]),
    fn("gdrive_doc_append", "Add to the end of a Google Doc. What's already in it stays as it is.", { account, file_id, content: { type: "string", description: "What to add. Only # headings, - bullets and **bold** become formatting" } }, [...one, "file_id", "content"]),
    fn("gdrive_sheet_create", "Make a Google Sheet from rows. Give the user its link.", { account, name: { type: "string", description: "The sheet's title" }, rows, folder_id }, [...one, "name", "rows"]),
    fn("gdrive_sheet_read", "A Google Sheet's cells with their row numbers, and the names of its tabs. Read before changing cells.", { account, file_id, range }, [...one, "file_id"]),
    fn("gdrive_sheet_append", "Add rows under a Google Sheet's last row. Match its columns: read it first if you don't know them.", { account, file_id, rows, tab: { type: "string", description: "The tab's name (default: the first)" } }, [...one, "file_id", "rows"]),
    fn("gdrive_sheet_update", "Overwrite cells in a Google Sheet. The user may be asked first.", { account, file_id, range, rows }, [...one, "file_id", "range", "rows"]),
    fn("gdrive_share", "Make a public link to a Google Drive file or folder: anyone who has the link can view it, not edit. The user is always asked first, so don't also ask in chat. If a search found several files that fit, ask which one before sharing.", { account, file_id }, [...one, "file_id"]),
    fn("gdrive_unshare", "Turn off a Google Drive file's public link. People it's shared with by name keep access.", { account, file_id }, [...one, "file_id"]),
    fn("gdrive_delete", "Move Google Drive files or folders to the trash. The user is always asked first, so don't also ask in chat.", { account, file_ids: { type: "array", items: { type: "string" } } }, [...one, "file_ids"]),
  ];
}
export const isGdriveTool = (name: string) => name.startsWith("gdrive_");

function refused(db: Db, email: string, error: string) {
  if (!/insufficient.*scope/i.test(error)) return new Error(`Google Drive: ${error}`);
  driveDenied(db, email);
  return new Error(`${email} didn't allow Google Drive. The user needs to sign in with Google again in Settings › Google on Gork's web page and tick the Drive box.`);
}

// Google counts storage in 1024s: a free account's "15 GB" is 15 × 1024³ bytes.
const gb = (n: number) => (n >= 1024 ** 4 ? `${+(n / 1024 ** 4).toFixed(2)} TB` : n >= 1024 ** 3 ? `${+(n / 1024 ** 3).toFixed(1)} GB` : `${+(n / 1024 ** 2).toFixed(1)} MB`);

/** The plain Google APIs (Drive, Docs, Sheets), for what the MCP server has no tools for. */
async function api(db: Db, email: string, method: string, url: string, body?: object | string, type = "application/json", timeout = 30_000): Promise<any> {
  const r = await ghttp.fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken(db, email)}`, ...(body ? { "content-type": type } : {}) },
    body: typeof body === "object" ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(timeout),
  });
  if (r.status === 204) return {};
  const j = (await r.json().catch(() => null)) as any;
  if (!r.ok || !j) throw refused(db, email, j?.error?.message ?? `it answered ${r.status}`);
  return j;
}
const FILES = "https://www.googleapis.com/drive/v3/files";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

/** Uploads text that Drive turns into a Google Doc (from Markdown) or Sheet (from CSV). */
async function convert(db: Db, email: string, name: string, to: "document" | "spreadsheet", from: string, content: string, folder: string) {
  const b = crypto.randomUUID();
  const meta = JSON.stringify({ name, mimeType: NATIVE + to, ...(folder ? { parents: [folder] } : {}) });
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${from}; charset=UTF-8\r\n\r\n${content}\r\n--${b}--`;
  const f = await api(db, email, "POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink", body, `multipart/related; boundary=${b}`, 120_000);
  return `${f.name} [id ${f.id}] in Google Drive (${email}). Link for the user: ${f.webViewLink}`;
}

/** Docs requests that add `content` at the end of a document whose body ends at `end`. Knows # headings, - bullets and **bold**. */
export function appendRequests(content: string, end: number): object[] {
  const gap = end > 2; // an empty document is one newline, ending at 2
  const base = end - 1 + (gap ? 1 : 0);
  let text = "";
  const styles: object[] = [], bullets: object[] = [];
  for (const raw of content.trim().split(/\r?\n/)) {
    if (text) text += "\n";
    const [, hashes = "", bullet = "", rest] = raw.trim().match(/^(?:(#{1,6})\s+|([-*])\s+)?(.*)$/)!;
    const start = base + text.length;
    for (const [i, part] of rest.split(/\*\*(.+?)\*\*/).entries()) {
      if (i % 2) styles.push({ updateTextStyle: { range: { startIndex: base + text.length, endIndex: base + text.length + part.length }, textStyle: { bold: true }, fields: "bold" } });
      text += part;
    }
    const range = { startIndex: start, endIndex: base + text.length + 1 }; // with its newline
    if (hashes) styles.push({ updateParagraphStyle: { range, paragraphStyle: { namedStyleType: `HEADING_${hashes.length}` }, fields: "namedStyleType" } });
    if (bullet) bullets.push({ createParagraphBullets: { range, bulletPreset: "BULLET_DISC_CIRCLE_SQUARE" } });
  }
  const all = { startIndex: base, endIndex: base + text.length + 1 };
  return [
    { insertText: { endOfSegmentLocation: {}, text: (gap ? "\n" : "") + text } },
    // New text takes after the paragraph before it: start from plain.
    { deleteParagraphBullets: { range: all } },
    { updateParagraphStyle: { range: all, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } },
    { updateTextStyle: { range: { ...all, endIndex: all.endIndex - 1 }, textStyle: {}, fields: "*" } },
    ...styles,
    ...bullets,
  ];
}

const csv = (rows: unknown[][]) => rows.map((r) => r.map((c) => (/[",\r\n]/.test(String(c ?? "")) ? `"${String(c).replace(/"/g, '""')}"` : String(c ?? ""))).join(",")).join("\r\n");
const rowsOf = (v: unknown): unknown[][] => {
  if (!Array.isArray(v) || !v.length || !v.every((r) => Array.isArray(r) && r.every((c) => c === null || ["string", "number", "boolean"].includes(typeof c)))) throw new Error('rows must be a list of rows, like [["Rent", 100]]');
  return v;
};

/** An account's storage, for the whole Google account. */
export async function driveStorage(db: Db, email: string, timeout = 30_000): Promise<{ summary: string; detail: string }> {
  const q = (await api(db, email, "GET", "https://www.googleapis.com/drive/v3/about?fields=storageQuota", undefined, undefined, timeout)).storageQuota;
  if (!q) throw new Error("Google Drive didn't say how much storage is used");
  const used = Number(q.usage), limit = Number(q.limit ?? 0); // no limit: unlimited storage
  const summary = limit ? `${gb(used)} of ${gb(limit)} used (${Math.round((used / limit) * 100)}%)` : `${gb(used)} used, no limit`;
  const left = !limit ? "" : used > limit ? `, over the limit by ${gb(used - limit)}` : `, ${gb(limit - used)} left`;
  return { summary, detail: `${summary}${left}. Drive: ${gb(Number(q.usageInDrive ?? 0))}, of which trash: ${gb(Number(q.usageInDriveTrash ?? 0))}. The rest is mostly Gmail and Google Photos.` };
}

async function drive(db: Db, email: string, tool: string, args: object): Promise<any> {
  const r = await mcpPost(ghttp.fetch, MCP, await accessToken(db, email), "tools/call", { name: tool, arguments: args }, AbortSignal.timeout(120_000)); // big files take a while
  const j = await mcpReply(r).catch(() => ({}));
  const text = (j.result?.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n");
  const error = j.error?.message ?? (j.result?.isError ? text || "it failed without saying why" : r.ok && j.result ? "" : `it answered ${r.status}`);
  if (error) throw refused(db, email, error);
  if (j.result.structuredContent) return j.result.structuredContent;
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`);
const kind = (m = "") => (m.startsWith(NATIVE) ? `Google ${m.slice(NATIVE.length)}` : m);
const line = (f: any, email: string) =>
  `- ${f.title} [id ${f.id}] (${[f.mimeType === FOLDER ? "folder" : kind(f.mimeType), Number(f.fileSize) && f.mimeType !== FOLDER ? mb(Number(f.fileSize)) : "", f.modifiedTime ? `changed ${new Date(f.modifiedTime).toLocaleDateString("en-CA")}` : "", f.owner && f.owner !== email ? `owner ${f.owner}` : "", f.parentId ? `in folder ${f.parentId}` : "", email].filter(Boolean).join(", ")})`;
const quoteTab = (t: string) => `'${t.replace(/'/g, "''")}'`;
const link = (f: any) => (f.viewUrl ? ` Link for the user: ${f.viewUrl}` : "");

type Out = { result: string; card?: ShellCard; files?: FileRef[] };

export async function runGdriveTool(db: Db, bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<Out> {
  try {
    return await act(db, bot, call, JSON.parse(call.arguments || "{}"), conversationId, card);
  } catch (e) {
    return { result: `Error: ${e instanceof SyntaxError ? "arguments were not valid JSON" : (e as Error).message}` };
  }
}

async function act(db: Db, bot: Bot, call: ToolCall, a: any, conversationId: number, card: (c: ShellCard) => void): Promise<Out> {
  const accts = driveAccounts(db);
  const given = a.account ? String(a.account).toLowerCase() : undefined;
  if (given && !accts.includes(given)) return { result: `Error: ${a.account} isn't connected to Google Drive` };
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const id = str(a.file_id), folder = str(a.folder_id), name = str(a.name);

  if (call.name === "gdrive_search" || call.name === "gdrive_recent") {
    const search = call.name === "gdrive_search";
    if (search && !str(a.query)) return { result: "Error: query is required" };
    const pageSize = Math.min(50, Math.max(1, Math.round(Number(a.limit)) || 20));
    const found = await Promise.all((given ? [given] : accts).map(async (email) => {
      const r = await drive(db, email, search ? "search_files" : "list_recent_files", { pageSize, excludeContentSnippets: true, ...(search ? { query: str(a.query), ...(a.newest_first ? { orderBy: "modifiedTime desc" } : {}) } : {}) });
      return { lines: (r.files ?? []).map((f: any) => line(f, email)) as string[], more: !!r.nextPageToken };
    }));
    const lines = found.flatMap((f) => f.lines);
    if (!lines.length) return { result: "No files found in Google Drive." };
    return { result: `${lines.length}${found.some((f) => f.more) ? "+" : ""} file(s):\n${lines.join("\n")}${search && found.some((f) => f.more) ? "\n(more matched: narrow the search)" : ""}` };
  }

  if (call.name === "gdrive_storage")
    return { result: (await Promise.all((given ? [given] : accts).map(async (e) => `${e}: ${(await driveStorage(db, e)).detail}`))).join("\n") || "Error: no account is connected to Google Drive" };

  const email = given ?? (accts.length === 1 ? accts[0] : undefined);
  if (!email) return { result: "Error: account is required" };
  const info = (fileId: string) => drive(db, email, "get_file_metadata", { fileId, excludeContentSnippets: true });
  // Same as the home file server: changes wait for the user unless Auto mode is on; delete always does.
  const confirm = async (command: string, reason: string, always = false): Promise<ShellCard | null> => {
    const c: ShellCard = { id: call.id, kind: "files", command: `${command}\nGoogle Drive: ${email}`, reason, status: "running" };
    return (always || !bot.auto_mode) && !(await askApproval(bot, c, conversationId, card)) ? null : c;
  };
  const finish = (c: ShellCard, output: string, result: string): Out => {
    const done: ShellCard = { ...c, status: "done", output };
    card(done);
    return { result, card: done };
  };
  const no: Out = { result: "The user did not approve, so nothing changed. Don't retry it." };
  if (["gdrive_read", "gdrive_info", "gdrive_get", "gdrive_copy", "gdrive_move", "gdrive_doc_append", "gdrive_sheet_read", "gdrive_sheet_append", "gdrive_sheet_update", "gdrive_share", "gdrive_unshare"].includes(call.name) && !id) return { result: "Error: file_id is required" };

  switch (call.name) {
    case "gdrive_read": {
      const r = await drive(db, email, "read_file_content", { fileId: id });
      return { result: r.fileContent || r.text || "Google Drive found no text in that file. Use gdrive_get to copy the file itself into the chat." };
    }
    case "gdrive_info": {
      const f = await info(id);
      return { result: line(f, email) + link(f) };
    }
    case "gdrive_get": {
      const f = await info(id);
      if (f.mimeType === FOLDER) return { result: "Error: that's a folder. Get the files in it one by one." };
      if (Number(f.fileSize) > MAX) return { result: `Error: ${f.title} is ${mb(Number(f.fileSize))}; only files up to ${mb(MAX)} can be copied.${link(f)}` };
      const native = String(f.mimeType).startsWith(NATIVE);
      const as = native ? (EXPORT[a.as] ? String(a.as) : f.mimeType === `${NATIVE}spreadsheet` ? "xlsx" : "pdf") : "";
      const r = await drive(db, email, "download_file_content", { fileId: id, ...(as ? { exportMimeType: EXPORT[as] } : {}) });
      if (typeof r.content !== "string") return { result: `Error: Google Drive didn't send the file${r.text ? `: ${String(r.text).slice(0, 200)}` : ""}` };
      const bytes = Buffer.from(r.content, "base64");
      if (bytes.length > MAX) return { result: `Error: ${f.title} is over ${mb(MAX)}.${link(f)}` };
      if (!native && f.fileSize !== undefined && bytes.length !== Number(f.fileSize)) return { result: `Error: Google Drive sent only part of ${f.title} (${bytes.length} of ${f.fileSize} bytes).${link(f)}` };
      const out = newFile(as && extname(f.title).toLowerCase() !== `.${as}` ? `${f.title}.${as}` : f.title);
      writeFileSync(out.path, bytes);
      const ref = out.ref();
      return { result: `Copied into the chat: [${ref.name}](${ref.url}) (${mb(ref.size)})`, files: [ref] };
    }
    case "gdrive_save": {
      const at = fileAt(String(a.link ?? ""));
      if (!at) return { result: `Error: no file "${a.link}": use an /api/files/… link from the chat` };
      if (at.size > MAX) return { result: `Error: that file is ${mb(at.size)}; only files up to ${mb(MAX)} can be saved to Google Drive` };
      // Stored files are named <time>-<name>; save them as <name>, and as they are: no turning a .docx into a Google Doc.
      const title = name || basename(at.path).replace(/^\d+-/, "");
      const f = await drive(db, email, "create_file", { title, base64Content: readFileSync(at.path).toString("base64"), contentMimeType: Bun.file(at.path).type.split(";")[0], disableConversionToGoogleType: true, ...(folder ? { parentId: folder } : {}) });
      return { result: `Saved to Google Drive: ${line(f, email).slice(2)}.${link(f)}` };
    }
    case "gdrive_new_folder": {
      if (!name) return { result: "Error: name is required" };
      const f = await drive(db, email, "create_file", { title: name, contentMimeType: FOLDER, ...(folder ? { parentId: folder } : {}) });
      if (f.mimeType !== FOLDER) return { result: `Error: Google Drive made “${name}” as ${kind(f.mimeType) || "something else"}, not a folder [id ${f.id}]. Tell the user.` };
      return { result: `Made the folder: ${line(f, email).slice(2)}.${link(f)}` };
    }
    case "gdrive_copy": {
      const f = await drive(db, email, "copy_file", { fileId: id, ...(name ? { title: name } : {}), ...(folder ? { parentId: folder } : {}) });
      return { result: `Copied: ${line(f, email).slice(2)}.${link(f)}` };
    }
    case "gdrive_move": {
      if (!folder && !name) return { result: "Error: give folder_id to move it, name to rename it, or both" };
      const f = await info(id);
      const to = !folder ? null : folder === "root" ? { title: "My Drive", mimeType: FOLDER } : await info(folder);
      if (to && to.mimeType !== FOLDER) return { result: `Error: ${to.title} isn't a folder` };
      const from = to && f.parentId ? await info(f.parentId).catch(() => null) : null; // only for the card
      const c = await confirm([`${to ? "Move" : "Rename"} ${f.title}`, from ? `From: ${from.title}` : "", to ? `To: ${to.title}` : "", name ? `New name: ${name}` : ""].filter(Boolean).join("\n"), to ? "Move a file in Google Drive" : "Rename a file in Google Drive");
      if (!c) return no;
      await drive(db, email, "update_file", { fileId: id, ...(folder ? { parentId: folder } : {}), ...(name ? { title: name } : {}) });
      return finish(c, to ? "Moved" : "Renamed", `${to ? `Moved ${f.title} to ${to.title}` : `Renamed ${f.title}`}${name ? `${to ? ", renamed" : ""} to ${name}` : ""}.`);
    }
    case "gdrive_doc_create": {
      if (!name || !str(a.content)) return { result: "Error: name and content are required" };
      return { result: `Made the Google Doc ${await convert(db, email, name, "document", "text/markdown", a.content, folder)}` };
    }
    case "gdrive_doc_append": {
      if (!str(a.content)) return { result: "Error: content is required" };
      const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(id)}`;
      const doc = await api(db, email, "GET", `${url}?fields=title,body(content(endIndex))`);
      await api(db, email, "POST", `${url}:batchUpdate`, { requests: appendRequests(a.content, doc.body.content.at(-1).endIndex) });
      return { result: `Added to the end of ${doc.title}. Link for the user: https://docs.google.com/document/d/${id}/edit` };
    }
    case "gdrive_sheet_create":
      if (!name) return { result: "Error: name is required" };
      return { result: `Made the Google Sheet ${await convert(db, email, name, "spreadsheet", "text/csv", csv(rowsOf(a.rows)), folder)}` };
    case "gdrive_sheet_read": {
      const url = `${SHEETS}/${encodeURIComponent(id)}`;
      const s = await api(db, email, "GET", `${url}?fields=properties.title,sheets.properties.title`);
      const tabs: string[] = (s.sheets ?? []).map((t: any) => t.properties.title);
      const v = await api(db, email, "GET", `${url}/values/${encodeURIComponent(str(a.range) || quoteTab(tabs[0]))}`);
      const first = Number(String(v.range).match(/![A-Z]*(\d+)/)?.[1] ?? 1);
      const lines = (v.values ?? []).map((r: unknown[], i: number) => `${first + i}: ${r.join(" | ")}`);
      return { result: `${s.properties.title}, tabs: ${tabs.join(", ")}\n${v.range}, each line is a row number and its cells:\n${lines.slice(0, 500).join("\n") || "(empty)"}${lines.length > 500 ? `\n… and ${lines.length - 500} more rows: read a smaller range` : ""}` };
    }
    case "gdrive_sheet_append": {
      const values = rowsOf(a.rows);
      const r = await api(db, email, "POST", `${SHEETS}/${encodeURIComponent(id)}/values/${encodeURIComponent(str(a.tab) ? quoteTab(str(a.tab)) : "A1")}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { values });
      return { result: `Added ${values.length} row(s) at ${r.updates?.updatedRange}. Link for the user: https://docs.google.com/spreadsheets/d/${id}/edit` };
    }
    case "gdrive_sheet_update": {
      const values = rowsOf(a.rows), at = str(a.range);
      if (!at) return { result: "Error: range is required" };
      const f = await info(id);
      const shown = values.slice(0, 10).map((r) => r.map((x) => (x === null ? "(unchanged)" : x === "" ? "(empty)" : x)).join(" | "));
      const c = await confirm(`Change cells in ${f.title}\nCells: ${at}\nTo:\n${shown.join("\n")}${values.length > 10 ? `\n… and ${values.length - 10} more rows` : ""}`, "Overwrite cells in a Google Sheet");
      if (!c) return no;
      const r = await api(db, email, "PUT", `${SHEETS}/${encodeURIComponent(id)}/values/${encodeURIComponent(at)}?valueInputOption=USER_ENTERED`, { values });
      return finish(c, "Changed", `Changed ${r.updatedCells ?? 0} cell(s) at ${r.updatedRange} in ${f.title}.${link(f)}`);
    }
    case "gdrive_share": {
      const f = await info(id);
      const c = await confirm(`Make a public link: ${f.title}${f.mimeType === FOLDER ? " (a folder, with everything in it, now and later)" : ""}\nAnyone with the link can view it`, `Share a ${f.mimeType === FOLDER ? "folder" : "file"} from Google Drive publicly`, true);
      if (!c) return no;
      await api(db, email, "POST", `${FILES}/${encodeURIComponent(id)}/permissions?supportsAllDrives=true`, { type: "anyone", role: "reader" });
      const { webViewLink } = await api(db, email, "GET", `${FILES}/${encodeURIComponent(id)}?supportsAllDrives=true&fields=webViewLink`);
      return finish(c, "Shared", `${f.title} is public: anyone with the link can view it. Link: ${webViewLink}`);
    }
    case "gdrive_unshare": {
      const url = `${FILES}/${encodeURIComponent(id)}/permissions`;
      const f = await info(id);
      const open = ((await api(db, email, "GET", `${url}?supportsAllDrives=true&pageSize=100&fields=permissions(id,type)`)).permissions ?? []).filter((p: any) => p.type === "anyone");
      if (!open.length) return { result: `${f.title} has no public link.` };
      const c = await confirm(`Turn off the public link: ${f.title}`, "Stop sharing a file publicly");
      if (!c) return no;
      for (const p of open) await api(db, email, "DELETE", `${url}/${encodeURIComponent(p.id)}?supportsAllDrives=true`);
      return finish(c, "Turned off", `${f.title}'s public link no longer works.`);
    }
    case "gdrive_delete": {
      const ids = [...new Set((Array.isArray(a.file_ids) ? a.file_ids : [a.file_ids]).map(str).filter(Boolean))] as string[];
      if (!ids.length) return { result: "Error: file_ids is required" };
      const files = await Promise.all(ids.map(async (i) => ({ ...(await info(i)), id: i })));
      const c = await confirm(`Move to trash:\n${files.map((f) => `${f.title}${f.mimeType === FOLDER ? " (a folder, with everything in it)" : ""}`).join("\n")}`, `Delete ${files.length > 1 ? `${files.length} items` : "a file"} from Google Drive`, true);
      if (!c) return no;
      const gone: string[] = [], failed: string[] = [];
      for (const f of files) await drive(db, email, "trash_file", { fileId: f.id }).then(() => gone.push(f.title), (e) => failed.push(`${f.title}: ${e.message}`));
      if (failed.length) return finish(c, `${gone.length} of ${files.length} moved to trash`, `Error: couldn't delete ${failed.join("; ")}.${gone.length ? ` In the trash: ${gone.join(", ")}.` : " Nothing was deleted."}`);
      return finish(c, "Moved to trash", `Moved to the trash in Google Drive: ${gone.join(", ")}.`);
    }
  }
  return { result: `Error: unknown tool ${call.name}` };
}

export const GDRIVE_LABELS: Record<string, [string, string]> = {
  gdrive_search: ["Searched Google Drive", "Searching Google Drive"],
  gdrive_recent: ["Looked at recent files in Google Drive", "Looking at recent files in Google Drive"],
  gdrive_storage: ["Checked Google storage", "Checking Google storage"],
  gdrive_read: ["Read a file in Google Drive", "Reading a file in Google Drive"],
  gdrive_info: ["Checked a file in Google Drive", "Checking a file in Google Drive"],
  gdrive_get: ["Fetched a file from Google Drive", "Fetching a file from Google Drive"],
  gdrive_save: ["Saved to Google Drive", "Saving to Google Drive"],
  gdrive_new_folder: ["Made a folder in Google Drive", "Making a folder in Google Drive"],
  gdrive_copy: ["Copied a file in Google Drive", "Copying a file in Google Drive"],
  gdrive_move: ["Moved or renamed a file in Google Drive", "Moving or renaming a file in Google Drive"],
  gdrive_doc_create: ["Made a Google Doc", "Making a Google Doc"],
  gdrive_doc_append: ["Added to a Google Doc", "Adding to a Google Doc"],
  gdrive_sheet_create: ["Made a Google Sheet", "Making a Google Sheet"],
  gdrive_sheet_read: ["Read a Google Sheet", "Reading a Google Sheet"],
  gdrive_sheet_append: ["Added rows to a Google Sheet", "Adding rows to a Google Sheet"],
  gdrive_sheet_update: ["Changed cells in a Google Sheet", "Changing cells in a Google Sheet"],
  gdrive_share: ["Made a public link in Google Drive", "Making a public link in Google Drive"],
  gdrive_unshare: ["Turned off a public link in Google Drive", "Turning off a public link in Google Drive"],
  gdrive_delete: ["Moved files to Google Drive's trash", "Deleting from Google Drive"],
};
