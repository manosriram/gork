import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import type { Tool, ToolCall } from "./types";
import { fileAt, filesDir, type FileRef } from "./phone";

// Everyday file work on chat files (attached, from phone_file_get, or made by these tools), with the server's
// command-line tools: vips (images), ghostscript + img2pdf (PDF), ffmpeg (video/audio), qrencode + zbarimg (QR),
// yt-dlp (downloads), python3 (zip, xlsx). New files go in the files folder and show under the reply.

const fn = (name: string, description: string, properties: Record<string, object>, required: string[]): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});
const FILE = { type: "string", description: "A file's /api/files/… link (attached, from phone_file_get, or made by a tool)" };
const FILES = { type: "array", items: FILE, description: "Files' /api/files/… links, in order" };

export const fileTools: Tool[] = [
  fn("image_convert", "Convert a picture (or a PDF's first page) to another format, optionally shrinking it.", {
    file: FILE,
    to: { type: "string", enum: ["png", "jpg", "webp", "avif", "heic", "gif", "tiff"] },
    max_size: { type: "number", description: "Longest side in pixels (optional; never enlarges)" },
    quality: { type: "number", description: "1-100 for jpg, webp, avif, heic (default 85)" },
  }, ["file", "to"]),
  fn("pdf_tool", "PDF work: merge PDFs, keep some pages, compress for email, make one PDF from pictures, or turn pages into PNGs.", {
    action: { type: "string", enum: ["merge", "pages", "compress", "from_images", "to_images"] },
    files: FILES,
    pages: { type: "string", description: 'For pages and to_images: e.g. "1-3,5" (to_images default: all, up to 20)' },
  }, ["action", "files"]),
  fn("media_tool", "Video and audio: compress a video (small enough for WhatsApp), pull out the audio as MP3, trim a clip, or make a GIF.", {
    action: { type: "string", enum: ["compress", "audio", "trim", "gif"] },
    file: FILE,
    start: { type: "string", description: 'For trim and gif: start time, e.g. "1:05" or "65.5" (optional)' },
    end: { type: "string", description: "For trim and gif: end time (optional)" },
  }, ["action", "file"]),
  fn("archive_tool", "Zip files into one .zip, or unzip a .zip into separate files.", {
    action: { type: "string", enum: ["zip", "unzip"] },
    files: FILES,
    name: { type: "string", description: "For zip: the zip's name (optional)" },
  }, ["action", "files"]),
  fn("qr_code", "Make a QR code picture from text (a link, Wi-Fi as WIFI:T:WPA;S:<name>;P:<password>;;, a UPI link…), or read the QR codes in a picture.", {
    action: { type: "string", enum: ["make", "read"] },
    text: { type: "string", description: "For make: what the code holds" },
    file: FILE,
  }, ["action"]),
  fn("spreadsheet", "Exact numbers from a CSV (a bank statement export, a list): row count, per-column totals, and totals grouped by a column; or turn a CSV into an .xlsx.", {
    action: { type: "string", enum: ["summary", "to_xlsx"] },
    file: FILE,
    group_by: { type: "string", description: "For summary: column to group totals by (optional)" },
    sum: { type: "string", description: "For summary with group_by: the column to add up" },
  }, ["action", "file"]),
  fn("download", "Save a file from a link into the chat: a direct file, or the video/audio on a page (YouTube, Instagram, X…). Up to 200 MB.", {
    url: { type: "string" },
    audio_only: { type: "boolean", description: "For a video page: keep only the audio (MP3)" },
  }, ["url"]),
];
export const FILE_TOOL_NAMES = new Set(fileTools.map((t) => t.function.name));

export const FILE_TOOL_LABELS: Record<string, (a: any, done: boolean) => string> = {
  image_convert: (a, d) => `${d ? "Converted" : "Converting"} the picture to ${String(a.to ?? "").toUpperCase()}`,
  pdf_tool: (a, d) => ({ merge: d ? "Merged the PDFs" : "Merging the PDFs", pages: d ? "Picked the pages" : "Picking pages", compress: d ? "Compressed the PDF" : "Compressing the PDF", from_images: d ? "Made a PDF" : "Making a PDF", to_images: d ? "Turned pages into pictures" : "Turning pages into pictures" })[String(a.action)] ?? "Working on the PDF",
  media_tool: (a, d) => ({ compress: d ? "Compressed the video" : "Compressing the video", audio: d ? "Pulled out the audio" : "Pulling out the audio", trim: d ? "Trimmed the clip" : "Trimming the clip", gif: d ? "Made a GIF" : "Making a GIF" })[String(a.action)] ?? "Working on the video",
  archive_tool: (a, d) => (a.action === "unzip" ? (d ? "Unzipped" : "Unzipping") : d ? "Zipped the files" : "Zipping the files"),
  qr_code: (a, d) => (a.action === "read" ? (d ? "Read the QR code" : "Reading the QR code") : d ? "Made a QR code" : "Making a QR code"),
  spreadsheet: (a, d) => (a.action === "to_xlsx" ? (d ? "Made a spreadsheet" : "Making a spreadsheet") : d ? "Added up the sheet" : "Adding up the sheet"),
  download: (a, d) => `${d ? "Downloaded" : "Downloading"} from ${(() => { try { return new URL(String(a.url)).hostname.replace(/^www\./, ""); } catch { return "the link"; } })()}`,
};

type Out = { result: string; files: FileRef[] };
class Fail extends Error {}
const fail = (m: string): never => {
  throw new Fail(m);
};

/** Runs a command (no shell). Fails with its first error line, or a hint to install it. */
async function run(argv: string[], opts: { timeout?: number; stdin?: string; install?: string } = {}): Promise<string> {
  let p;
  try {
    p = Bun.spawn(argv, { stdin: opts.stdin === undefined ? "ignore" : new TextEncoder().encode(opts.stdin), stdout: "pipe", stderr: "pipe", timeout: opts.timeout ?? 120_000 });
  } catch {
    return fail(`${argv[0]} isn't installed on the server${opts.install ? ` (apt install ${opts.install})` : ""}`);
  }
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) fail(`${argv[0]} failed: ${err.trim().split("\n").filter(Boolean).at(-1)?.slice(0, 200) ?? `exit ${code}`}`);
  return out;
}

const clean = (s: string) => basename(s).replace(/[^\w.\- ]/g, "_").replace(/^\.+/, "") || "file";
const shown = (path: string) => basename(path).replace(/^\d+-/, "");
const stem = (path: string) => shown(path).replace(/\.[^.]+$/, "");
let seq = 0;
/** A new path in the files folder, and the chat file for it once written. */
/** The text of a PDF's first pages: pdftotext when it's installed, else Ghostscript (which pdf_tool already needs).
 *  "" for a scan with no text layer. Throws when neither is installed. */
export async function pdfText(path: string, pages = 30): Promise<string> {
  const argv = Bun.which("pdftotext") ? ["pdftotext", "-l", String(pages), "-layout", path, "-"] : [...GS, "-sDEVICE=txtwrite", "-dFirstPage=1", `-dLastPage=${pages}`, "-sOutputFile=-", path];
  const text = await run(argv, { install: "poppler-utils or ghostscript", timeout: 60_000 });
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function newFile(name: string) {
  const n = clean(name);
  const path = join(filesDir(), `${Date.now()}${String(seq++ % 1000).padStart(3, "0")}-${n}`);
  return { path, ref: (): FileRef => ({ name: n, url: `/api/files/${encodeURIComponent(basename(path))}`, size: statSync(path).size }) };
}
const input = (link: unknown) => fileAt(String(link ?? "")) ?? fail(`no file "${link}": use an /api/files/… link from the chat`);
const inputs = (links: unknown) => (Array.isArray(links) ? links : [links]).filter(Boolean).map((l) => input(l).path);
const done = (what: string, files: FileRef[]): Out => ({
  result: `${what}. Links for the user: ${files.map((f) => `[${f.name}](${f.url}) (${Math.ceil(f.size / 1024)} KB)`).join(", ")}`,
  files,
});
const time = (v: unknown) => {
  if (v === undefined || v === null || v === "") return undefined;
  const s = String(v).trim();
  return /^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s) ? s : fail(`"${s}" isn't a time: use seconds or m:ss`);
};
const scratch = () => mkdtempSync(join(tmpdir(), "gork-"));

export async function runFileTool(call: ToolCall): Promise<Out> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON", files: [] };
  }
  try {
    switch (call.name) {
      case "image_convert": return await image(a);
      case "pdf_tool": return await pdf(a);
      case "media_tool": return await media(a);
      case "archive_tool": return await archive(a);
      case "qr_code": return await qr(a);
      case "spreadsheet": return await spreadsheet(a);
      case "download": return await download(a);
    }
    return { result: `Error: unknown tool ${call.name}`, files: [] };
  } catch (e) {
    if (e instanceof Fail) return { result: `Error: ${e.message}`, files: [] };
    throw e;
  }
}

// ---- Images ----

const IMAGE = ["png", "jpg", "webp", "avif", "heic", "gif", "tiff"];
async function image(a: Record<string, any>): Promise<Out> {
  const src = input(a.file).path;
  const asked = String(a.to ?? "").toLowerCase().replace(/^\./, "");
  const to = ({ jpeg: "jpg", tif: "tiff", heif: "heic" } as Record<string, string>)[asked] ?? asked;
  if (!IMAGE.includes(to)) fail(`can't convert to "${a.to}": use one of ${IMAGE.join(", ")}`);
  const opts = ["jpg", "webp", "avif", "heic"].includes(to) ? `[Q=${Math.min(100, Math.max(1, Math.round(Number(a.quality) || 85)))}]` : "";
  const out = newFile(`${stem(src)}.${to}`);
  const max = Math.round(Number(a.max_size) || 0);
  await run(max > 0 ? ["vips", "thumbnail", src, out.path + opts, String(max), "--height", String(max), "--size", "down"] : ["vips", "copy", src, out.path + opts], { install: "libvips-tools" });
  return done(`Converted to ${to.toUpperCase()}`, [out.ref()]);
}

// ---- PDF ----

const GS = ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER"];
async function pdf(a: Record<string, any>): Promise<Out> {
  const srcs = inputs(a.files);
  if (!srcs.length) fail("give at least one file");
  const pages = a.pages ? String(a.pages).replace(/\s/g, "") : "";
  if (pages && !/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(pages)) fail(`"${a.pages}" isn't a page list: use e.g. 1-3,5`);
  switch (a.action) {
    case "merge": {
      if (srcs.length < 2) fail("merging needs two or more PDFs");
      const out = newFile(`${stem(srcs[0])}-merged.pdf`);
      await run([...GS, "-sDEVICE=pdfwrite", `-sOutputFile=${out.path}`, ...srcs], { install: "ghostscript" });
      return done(`Merged ${srcs.length} PDFs`, [out.ref()]);
    }
    case "pages": {
      if (!pages) fail('say which pages, e.g. "1-3,5"');
      const out = newFile(`${stem(srcs[0])}-pages-${pages.replace(/,/g, "_")}.pdf`);
      await run([...GS, "-sDEVICE=pdfwrite", `-sPageList=${pages}`, `-sOutputFile=${out.path}`, srcs[0]], { install: "ghostscript" });
      return done(`Kept pages ${pages}`, [out.ref()]);
    }
    case "compress": {
      const out = newFile(`${stem(srcs[0])}-small.pdf`);
      await run([...GS, "-sDEVICE=pdfwrite", "-dPDFSETTINGS=/ebook", "-dCompatibilityLevel=1.5", `-sOutputFile=${out.path}`, srcs[0]], { install: "ghostscript" });
      const before = statSync(srcs[0]).size, f = out.ref();
      if (f.size >= before) return { result: `It's already as small as it gets (${Math.ceil(before / 1024)} KB): use the original.`, files: [] };
      return done(`Compressed from ${Math.ceil(before / 1024)} KB`, [f]);
    }
    case "from_images": {
      // Through JPEG first: img2pdf refuses transparency, and this also takes HEIC/WebP.
      const dir = scratch();
      try {
        const jpgs: string[] = [];
        for (const [i, s] of srcs.entries()) {
          const j = join(dir, `${i}.jpg`);
          await run(["vips", "copy", s, `${j}[Q=90]`], { install: "libvips-tools" });
          jpgs.push(j);
        }
        const out = newFile(`${stem(srcs[0])}${srcs.length > 1 ? `-and-${srcs.length - 1}-more` : ""}.pdf`);
        await run(["img2pdf", "--pagesize", "A4", "--fit", "into", "-o", out.path, ...jpgs], { install: "img2pdf" });
        return done(`Made a ${srcs.length}-page PDF`, [out.ref()]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    case "to_images": {
      const dir = scratch();
      try {
        await run([...GS, "-sDEVICE=png16m", "-r150", ...(pages ? [`-sPageList=${pages}`] : ["-dFirstPage=1", "-dLastPage=20"]), `-sOutputFile=${join(dir, "p%03d.png")}`, srcs[0]], { install: "ghostscript", timeout: 300_000 });
        const refs: FileRef[] = [];
        for (const [i, m] of readdirSync(dir).sort().slice(0, 20).entries()) {
          const out = newFile(`${stem(srcs[0])}-page-${i + 1}.png`);
          await Bun.write(out.path, Bun.file(join(dir, m)));
          refs.push(out.ref());
        }
        return done(`Turned ${refs.length} page${refs.length === 1 ? "" : "s"} into pictures`, refs);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return fail(`unknown action "${a.action}"`);
}

// ---- Video and audio ----

async function media(a: Record<string, any>): Promise<Out> {
  const src = input(a.file).path;
  const start = time(a.start), end = time(a.end);
  const cut = [...(start ? ["-ss", start] : []), ...(end ? ["-to", end] : [])];
  const ff = (args: string[]) => run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", ...args], { install: "ffmpeg", timeout: 600_000 });
  const video = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-vf", "scale='min(1280,iw)':-2", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"];
  const audioIn = /\.(mp3|m4a|aac|wav|ogg|opus|flac|amr)$/i.test(src);
  switch (a.action) {
    case "compress": {
      const out = newFile(`${stem(src)}-small.mp4`);
      await ff(["-i", src, ...video, out.path]);
      return done(`Compressed from ${(statSync(src).size / 1048576).toFixed(1)} MB`, [out.ref()]);
    }
    case "audio": {
      const out = newFile(`${stem(src)}.mp3`);
      await ff(["-i", src, ...cut, "-vn", "-c:a", "libmp3lame", "-q:a", "2", out.path]);
      return done("Pulled out the audio", [out.ref()]);
    }
    case "trim": {
      if (!cut.length) fail("give a start, an end, or both");
      const out = newFile(`${stem(src)}-clip.${audioIn ? "mp3" : "mp4"}`);
      await ff(["-i", src, ...cut, ...(audioIn ? ["-vn", "-c:a", "libmp3lame", "-q:a", "2"] : video), out.path]);
      return done(`Trimmed${start ? ` from ${start}` : ""}${end ? ` to ${end}` : ""}`, [out.ref()]);
    }
    case "gif": {
      const out = newFile(`${stem(src)}.gif`);
      // Default to the first 10 seconds: a whole video makes a huge GIF.
      await ff([...(start ? ["-ss", start] : []), "-i", src, "-t", end ? String(Math.max(0.1, secs(end) - secs(start ?? "0"))) : "10", "-vf", "fps=12,scale='min(480,iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", out.path]);
      return done("Made a GIF", [out.ref()]);
    }
  }
  return fail(`unknown action "${a.action}"`);
}
const secs = (t: string) => t.split(":").reduce((s, p) => s * 60 + Number(p), 0);

// ---- Zip ----

const MAX_UNZIP = 500 * 1024 * 1024, MAX_ENTRIES = 200;
// Unzip lists first and refuses bombs; names are flattened to their base name, so nothing lands outside the folder.
const PY_ZIP = `
import json, sys, zipfile, os
op, out, rest = sys.argv[1], sys.argv[2], sys.argv[3:]
if op == "zip":
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        seen = set()
        for i in range(0, len(rest), 2):
            name = rest[i + 1]; base, ext = os.path.splitext(name); n = 1
            while name in seen: n += 1; name = f"{base}-{n}{ext}"
            seen.add(name); z.write(rest[i], name)
else:
    with zipfile.ZipFile(rest[0]) as z:
        items = [i for i in z.infolist() if not i.is_dir() and not os.path.basename(i.filename).startswith(".") and "__MACOSX" not in i.filename]
        if len(items) > ${MAX_ENTRIES} or sum(i.file_size for i in items) > ${MAX_UNZIP}: print(json.dumps({"error": "too big to unzip here"})); sys.exit()
        done = []
        for n, i in enumerate(items):
            dest = os.path.join(out, f"{n:03d}")
            with z.open(i) as src, open(dest, "wb") as dst:
                while chunk := src.read(1 << 20): dst.write(chunk)
            done.append([dest, os.path.basename(i.filename)])
        print(json.dumps({"files": done}))
`;
async function archive(a: Record<string, any>): Promise<Out> {
  const srcs = inputs(a.files);
  if (!srcs.length) fail("give at least one file");
  if (a.action === "zip") {
    const out = newFile(`${String(a.name ?? "").replace(/\.zip$/i, "") || (srcs.length === 1 ? stem(srcs[0]) : "files")}.zip`);
    await run(["python3", "-c", PY_ZIP, "zip", out.path, ...srcs.flatMap((s) => [s, shown(s)])], { install: "python3" });
    return done(`Zipped ${srcs.length} file${srcs.length === 1 ? "" : "s"}`, [out.ref()]);
  }
  if (a.action === "unzip") {
    const dir = scratch();
    try {
      let r: { error?: string; files?: [string, string][] };
      try {
        r = JSON.parse(await run(["python3", "-c", PY_ZIP, "unzip", dir, srcs[0]], { install: "python3" }));
      } catch (e) {
        if (e instanceof Fail && /BadZipFile|not a zip/i.test(e.message)) fail("that isn't a zip file");
        throw e;
      }
      if (r.error) fail(r.error);
      const refs = await Promise.all((r.files ?? []).map(async ([p, n]) => {
        const out = newFile(n);
        await Bun.write(out.path, Bun.file(p));
        return out.ref();
      }));
      return done(`Unzipped ${refs.length} file${refs.length === 1 ? "" : "s"}`, refs.slice(0, 30));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return fail(`unknown action "${a.action}"`);
}

// ---- QR codes ----

async function qr(a: Record<string, any>): Promise<Out> {
  if (a.action === "make") {
    const text = String(a.text ?? "");
    if (!text) fail("say what the code should hold");
    if (text.length > 2000) fail("that's too long for a QR code");
    const out = newFile("qr-code.png");
    await run(["qrencode", "-o", out.path, "-s", "12", "-m", "2", "-l", "M"], { stdin: text, install: "qrencode" });
    return done("Made the QR code", [out.ref()]);
  }
  if (a.action === "read") {
    const src = input(a.file).path;
    const dir = scratch();
    try {
      const png = join(dir, "in.png"); // zbarimg can't read HEIC/WebP: go through PNG
      await run(["vips", "copy", src, png], { install: "libvips-tools" });
      let text = "";
      try {
        text = await run(["zbarimg", "--quiet", "--raw", png], { install: "zbar-tools" });
      } catch (e) {
        if (e instanceof Fail && /exit 4|failed: $/.test(e.message)) return { result: "No QR code or barcode found in that picture.", files: [] };
        throw e;
      }
      return { result: text.trim() ? `Found:\n${text.trim()}` : "No QR code or barcode found in that picture.", files: [] };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return fail(`unknown action "${a.action}"`);
}

// ---- Spreadsheets ----

/** RFC 4180 CSV (quotes, doubled quotes, newlines in quotes); a tab- or semicolon-separated file is fine too. */
export function parseCsv(text: string): string[][] {
  const first = text.split("\n", 1)[0];
  const sep = [",", "\t", ";"].map((c) => [c, first.split(c).length] as const).sort((x, y) => y[1] - x[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === sep) row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell), (cell = "");
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** "₹1,234.50", "(12.00)", "-3", "1.2k"-free: plain amounts only. NaN for anything else. */
export function num(s: string): number {
  if (/,(?!(\d{2,3},)*\d{3}(\D|$))/.test(s) || /\..*,/.test(s.replace(/^\s*rs\./i, ""))) return NaN; // "12,50" and "1.234,50": a decimal comma, not grouping
  let t = s.trim().replace(/^(rs\.?|inr|usd|eur)\s*/i, "").replace(/[₹$€£,\s]/g, "");
  const neg = /^\(.*\)$/.test(t) || /dr$/i.test(t);
  t = t.replace(/^\(|\)$/g, "").replace(/(cr|dr)$/i, "");
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) return NaN;
  const n = (neg ? -1 : 1) * Number(t);
  return Number.isFinite(n) ? n : NaN;
}
const round = (n: number) => Number(n.toFixed(6)); // keeps small decimals, drops float noise

export function summarize(rows: string[][], groupBy?: string, sum?: string): string {
  const [head, ...body] = rows;
  if (!head || !body.length) return "Error: the sheet has no rows under its header";
  const col = (name: string) => {
    const i = head.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase());
    return i >= 0 ? i : fail(`no column "${name}": the columns are ${head.join(", ")}`);
  };
  const lines = [`${body.length} rows. Columns: ${head.join(", ")}`];
  head.forEach((h, i) => {
    const vals = body.map((r) => num(r[i] ?? "")).filter((v) => !Number.isNaN(v));
    if (vals.length < Math.max(1, body.filter((r) => (r[i] ?? "").trim()).length * 0.8)) return; // mostly not numbers
    const total = vals.reduce((s, v) => s + v, 0);
    lines.push(`${h}: total ${round(total)}, ${vals.length} values, min ${round(vals.reduce((x, y) => Math.min(x, y)))}, max ${round(vals.reduce((x, y) => Math.max(x, y)))}, average ${round(total / vals.length)}`);
  });
  if (groupBy) {
    const g = col(groupBy), s = sum ? col(sum) : -1;
    const groups = new Map<string, { n: number; total: number; invalid: number }>();
    for (const r of body) {
      const k = (r[g] ?? "").trim() || "(blank)";
      const e = groups.get(k) ?? { n: 0, total: 0, invalid: 0 };
      e.n++;
      if (s >= 0) {
        const v = num(r[s] ?? "");
        if (!Number.isNaN(v)) e.total += v;
        else if ((r[s] ?? "").trim()) e.invalid++;
      }
      groups.set(k, e);
    }
    const sorted = [...groups].sort((x, y) => (s >= 0 ? Math.abs(y[1].total) - Math.abs(x[1].total) : y[1].n - x[1].n));
    lines.push(`By ${head[g]}${s >= 0 ? ` (total ${head[s]})` : ""}:`, ...sorted.slice(0, 40).map(([k, e]) => `- ${k}: ${s >= 0 ? `${round(e.total)} (${e.n} rows${e.invalid ? `, ${e.invalid} not a number` : ""})` : `${e.n} rows`}`));
    if (sorted.length > 40) lines.push(`… and ${sorted.length - 40} more groups`);
  }
  return lines.join("\n");
}

// A minimal .xlsx: one sheet, numbers as numbers, everything else as text.
const PY_XLSX = `
import json, sys, zipfile
from xml.sax.saxutils import escape
rows = json.load(sys.stdin)
def col(i):
    s = ""
    i += 1
    while i: i, r = divmod(i - 1, 26); s = chr(65 + r) + s
    return s
def cell(r, c, v):
    ref = f"{col(c)}{r + 1}"
    if isinstance(v, (int, float)): return f'<c r="{ref}"><v>{v}</v></c>'
    t = "".join(ch for ch in str(v) if ch in "\\t\\n\\r" or ord(ch) >= 32)
    bold = ' s="1"' if r == 0 else ""
    return f'<c r="{ref}" t="inlineStr"{bold}><is><t xml:space="preserve">{escape(t)}</t></is></c>'
sheet = "".join(f'<row r="{r + 1}">' + "".join(cell(r, c, v) for c, v in enumerate(row)) + "</row>" for r, row in enumerate(rows))
files = {
  "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml": '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  "xl/styles.xml": '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  "xl/worksheets/sheet1.xml": f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetData>{sheet}</sheetData></worksheet>',
}
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for name, body in files.items(): z.writestr(name, body)
`;

async function spreadsheet(a: Record<string, any>): Promise<Out> {
  const src = input(a.file).path;
  if (!/\.(csv|tsv|txt)$/i.test(src)) fail("only CSV files (export the sheet as CSV first)");
  const rows = parseCsv(readFileSync(src, "utf8").replace(/^﻿/, ""));
  if (a.action === "summary") {
    return { result: summarize(rows, a.group_by ? String(a.group_by) : undefined, a.sum ? String(a.sum) : undefined), files: [] };
  }
  if (a.action === "to_xlsx") {
    if (rows.length > 100_000) fail("that's more rows than this can convert");
    const out = newFile(`${stem(src)}.xlsx`);
    // Header stays text; amount-looking cells become numbers so the sheet can add them up.
    const typed = rows.map((r, i) => (i === 0 ? r : r.map((c) => (Number.isNaN(num(c)) || !c.trim() ? c : num(c)))));
    await run(["python3", "-c", PY_XLSX, out.path], { stdin: JSON.stringify(typed), install: "python3" });
    return done(`Made a spreadsheet with ${rows.length - 1} rows`, [out.ref()]);
  }
  return fail(`unknown action "${a.action}"`);
}

// ---- Downloads ----

const MAX_DOWNLOAD = 200 * 1024 * 1024;
async function download(a: Record<string, any>): Promise<Out> {
  let url: URL;
  try {
    url = new URL(String(a.url ?? ""));
  } catch {
    return fail(`"${a.url}" isn't a link`);
  }
  if (!/^https?:$/.test(url.protocol)) fail("only http and https links");
  let res: Response | undefined;
  try {
    res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers: { "user-agent": "Mozilla/5.0" } });
  } catch {}
  const type = res?.headers.get("content-type") ?? "";
  // A page (or a site that refuses plain fetches): let yt-dlp find the video or audio on it.
  if (!res?.ok || /text\/html/.test(type) || a.audio_only) {
    await res?.body?.cancel();
    const dir = scratch();
    try {
      const fmt = a.audio_only ? ["-x", "--audio-format", "mp3"] : ["-S", "res:720,ext:mp4:m4a"];
      const path = (await run(["yt-dlp", "--no-playlist", "--no-progress", "--quiet", "--restrict-filenames", "--max-filesize", "200M", ...fmt, "-o", join(dir, "%(title).80s.%(ext)s"), "--print", "after_move:filepath", url.href], { install: "yt-dlp", timeout: 600_000 })).trim().split("\n").at(-1);
      if (!path) fail(res && !res.ok ? `the site answered ${res.status}` : "there's no video or file to save on that page");
      const out = newFile(basename(path!));
      await Bun.write(out.path, Bun.file(path!));
      return done("Downloaded", [out.ref()]);
    } catch (e) {
      if (e instanceof Fail && /Unsupported URL|no video|There's no video/i.test(e.message)) fail("there's no video or file to save on that page; use web_fetch to read it");
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (Number(res.headers.get("content-length")) > MAX_DOWNLOAD) fail("that file is over 200 MB");
  const disp = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
  let name = decodeURIComponent(disp ?? basename(url.pathname)) || url.hostname;
  if (!extname(name)) name += { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "application/zip": ".zip", "text/csv": ".csv" }[type.split(";")[0]] ?? "";
  const out = newFile(name);
  const w = Bun.file(out.path).writer();
  let size = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_DOWNLOAD) fail("that file is over 200 MB");
      w.write(chunk);
    }
  } catch (e) {
    await w.end();
    rmSync(out.path, { force: true });
    throw e;
  }
  await w.end();
  return done("Downloaded", [out.ref()]);
}
