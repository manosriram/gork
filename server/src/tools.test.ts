import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calc, convert, everydayHttp, runEverydayTool, worldTime } from "./everyday";
import { num, parseCsv, runFileTool, summarize } from "./filetools";
import { fileAt, parseTxn, saveUpload, spendingReport } from "./phone";
import { parseAt } from "./tasks";

let dir = "", prev: string | undefined;
beforeAll(() => ((prev = process.env.GORK_DATA), (process.env.GORK_DATA = dir = mkdtempSync(join(tmpdir(), "gork-tools-")))));
afterAll(() => ((process.env.GORK_DATA = prev), rmSync(dir, { recursive: true, force: true })));
const tool = (name: string, args: object) => runFileTool({ id: "c", name, arguments: JSON.stringify(args) });
const has = (cmd: string) => !!Bun.which(cmd);
// A 1×1 red PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64");
const upload = (name: string, body: Uint8Array | string, mime = "application/octet-stream") => (saveUpload(name, typeof body === "string" ? new TextEncoder().encode(body) : body, mime) as { url: string }).url;

test("calculate: precedence, powers, functions, group separators, and no eval", () => {
  expect(calc("2 + 3 * 4")).toBe(14);
  expect(calc("(1249.50 + 380) * 0.18")).toBeCloseTo(293.31, 10);
  expect(calc("-2^2")).toBe(-4);
  expect(calc("2^3^2")).toBe(512);
  expect(calc("1,24,500 / 12")).toBeCloseTo(10375, 10);
  expect(calc("3 x 4 + exp(0)")).toBe(13);
  expect(calc("sqrt(16) + abs(-2) + 10 % 4")).toBe(8);
  expect(calc("18% of 500")).toBe(90);
  expect(() => calc("1/0")).toThrow(/finite/);
  expect(() => calc("process.exit()")).toThrow(/unknown/);
  expect(() => calc("2 +")).toThrow(/ends too soon/);
});

test("calculate: keeps paise in big amounts, and marks results past 2^53 as approximate", async () => {
  const call = (expression: string) => runEverydayTool({ id: "c", name: "calculate", arguments: JSON.stringify({ expression }) });
  expect(await call("12345678901.13 + 0.10")).toBe("12345678901.13 + 0.10 = 12345678901.23");
  expect(await call("0.1 + 0.2")).toBe("0.1 + 0.2 = 0.3");
  expect(await call("9007199254740990 + 1")).toBe("9007199254740990 + 1 = 9007199254740991");
  expect(await call("2^64")).toBe("2^64 ≈ 18446744073709600000");
});

test("convert_units: units, temperature, mismatches, and currency through the rates service", async () => {
  expect(await convert(10, "km", "mi")).toBe("10 km = 6.213711922 mi");
  expect(await convert(100, "F", "C")).toBe("100 F = 37.78 C");
  expect(await convert(1, "GiB", "MB")).toBe("1 GiB = 1073.741824 MB");
  await expect(convert(1, "kg", "km")).rejects.toThrow(/weight .* length/);
  const real = everydayHttp.fetch;
  everydayHttp.fetch = async (url) => (expect(url).toContain("from=USD&to=INR"), Response.json({ date: "2026-12-14", rates: { INR: 84.5 } }));
  try {
    expect(await convert(12, "usd", "inr")).toContain("12 USD = 1014.00 INR");
  } finally {
    everydayHttp.fetch = real;
  }
});

test("world_time converts a wall time between zones, across a date line", () => {
  const now = Date.UTC(2026, 11, 15, 6, 0); // 15 Dec, 11:30 in Kolkata
  const out = worldTime(["America/New_York", "Asia/Tokyo"], "09:00", "Asia/Kolkata", now);
  expect(out).toMatch(/America\/New_York: Mon 14 Dec(,| at) 22:30 \(UTC-05:00\)/); // Linux writes the comma, macOS "at";
  expect(out).toMatch(/Asia\/Tokyo: Tue 15 Dec(,| at) 12:30 \(UTC\+09:00\)/);
  expect(() => worldTime(["Mars/Base"], undefined, "Asia/Kolkata")).toThrow(/unknown zone/);
});

test("dates that don't exist are refused, not rolled into the next month", () => {
  expect(() => worldTime(["UTC"], "2026-02-30 10:00")).toThrow(/isn't a time/);
  expect(() => worldTime(["UTC"], "25:99")).toThrow(/isn't a time/);
  expect(parseAt("2099-02-29T09:00")).toMatch(/isn't a valid time/);
  expect(parseAt("2096-02-29T09:00")).toBeNumber();
});

test("spreadsheet: CSV quirks, amounts, and grouped totals", () => {
  const rows = parseCsv('Date,Payee,Amount\r\n1 Dec,"Swiggy, Inc",₹1,250.50\n2 Dec,Uber,(300)\n3 Dec,Swiggy, Inc,49.5\n');
  expect(rows[1]).toEqual(["1 Dec", "Swiggy, Inc", "₹1", "250.50"]); // an unquoted comma in an amount splits it: the summary says so by not adding it
  const ok = parseCsv('Date,Payee,Amount\n1 Dec,"Swiggy, Inc","₹1,250.50"\n2 Dec,Uber,(300)\n3 Dec,"Swiggy, Inc",49.5\n');
  expect(num("₹1,250.50")).toBe(1250.5);
  expect(num("(300)")).toBe(-300);
  expect(num("Dec")).toBeNaN();
  const s = summarize(ok, "payee", "amount");
  expect(s).toContain("3 rows");
  expect(s).toContain("Amount: total 1000");
  expect(s).toContain("- Swiggy, Inc: 1300 (2 rows)");
  expect(() => summarize(ok, "shop", "amount")).toThrow(/no column "shop"/);
});

test("spreadsheet: grouped sums retain small decimals and report invalid or non-finite cells", () => {
  const precise = summarize([["Group", "Amount"], ["a", "0.001"], ["a", "0.002"], ["b", "0.1"], ["b", "0.2"]], "group", "amount");
  expect(precise).toContain("- a: 0.003 (2 rows)");
  expect(precise).toContain("- b: 0.3 (2 rows)");
  expect(num("Infinity")).toBeNaN();
  expect(num("1,24,500.50")).toBe(124500.5);
  expect(num("Rs. 1,250")).toBe(1250);
  for (const decimalComma of ["12,50", "1.234,50"]) expect(num(decimalComma)).toBeNaN();
  expect(summarize([["Amount"], ...Array.from({ length: 200_000 }, () => ["0.1"])])).toContain("total 20000, 200000 values, min 0.1, max 0.1");
  expect(summarize([["Group", "Amount"], ["a", "1"], ["a", ""]], "group", "amount")).toContain("- a: 1 (2 rows)");
  expect(num("9".repeat(400))).toBeNaN();
  const invalid = summarize([["Group", "Amount"], ["a", "1"], ["a", "Infinity"], ["a", "2"], ["b", "9".repeat(400)]], "group", "amount");
  expect(invalid).toContain("- a: 3 (3 rows, 1 not a number)");
  expect(invalid).toContain("- b: 0 (1 rows, 1 not a number)");
});

test("phone_spending reads bank and UPI texts, skips OTPs and reminders, and counts a payment texted twice once", () => {
  expect(parseTxn("Rs.450.00 debited from A/c XX1234 on 14-12-26 to VPA swiggy@axis UPI Ref 1234")).toEqual({ amount: 450, kind: "debit", payee: "swiggy@axis", reference: "1234" });
  expect(parseTxn("INR 2,000.00 spent on HDFC Bank Card XX99 at AMAZON PAY on 2026-12-13. Avl Lmt INR 50,000")).toEqual({ amount: 2000, kind: "debit", payee: "AMAZON PAY" });
  expect(parseTxn("Your a/c XX12 is credited with Rs 15,000.00 by NEFT from ACME CORP on 01-12")).toMatchObject({ amount: 15000, kind: "credit", payee: "ACME CORP" });
  expect(parseTxn("123456 is your OTP for a txn of Rs 999 at FLIPKART")).toBeNull();
  expect(parseTxn("Your bill of Rs 1200 is due on 20-12")).toBeNull();
  const t = Date.UTC(2026, 11, 14, 10);
  const report = spendingReport([
    { from: "AX-HDFCBK", body: "Rs.450.00 debited from A/c XX1234 to VPA swiggy@axis UPI Ref 1", at: t, sent: false },
    { from: "GPAY", body: "You paid Rs 450 to swiggy@axis UPI transaction ID: 1", at: t + 60_000, sent: false },
    { from: "AX-HDFCBK", body: "Rs.450.00 debited from A/c XX1234 to VPA swiggy@axis UPI Ref 2", at: t + 90_000, sent: false },
    { from: "AX-HDFCBK", body: "Rs.450.00 debited from A/c XX1234 to VPA swiggy@axis UPI Ref 3", at: t + 120_000, sent: false },
    { from: "AX-HDFCBK", body: "INR 2,000.00 spent on Card XX99 at AMAZON PAY on 2026-12-13", at: t - 86_400_000, sent: false },
    { from: "AX-HDFCBK", body: "INR 2,000.00 spent on Card XX99 at AMAZON PAY on 2026-12-13", at: t - 86_400_000 + 30_000, sent: false },
    { from: "AX-HDFCBK", body: "Rs 15,000 credited to a/c XX12 by NEFT from ACME CORP", at: t, sent: false },
  ], 30);
  expect(report).toContain("Spent: ₹3,350 in 4 payments. Received: ₹15,000 in 1.");
  expect(report).toContain("- AMAZON PAY: ₹2,000 (1)");

  const spent = (...bodies: string[]) => spendingReport(bodies.map((body, i) => ({ from: `S${i}`, body, at: t + i * 30_000, sent: false })), 30).split("\n")[1];
  // One payment, two senders, no shared reference: once. Then a second payment of the same amount with its own reference.
  expect(spent("You paid Rs 500 to Uber", "Rs 500 debited to VPA uber@axis UPI Ref 11")).toContain("₹500 in 1 ");
  expect(spent("You paid Rs 500 to Uber", "Rs 500 debited to VPA uber@axis UPI Ref 11", "Rs 500 debited to VPA uber@axis UPI Ref 12")).toContain("₹1,000 in 2 ");
  // "Refund" isn't a reference, and a transfer between your own accounts is both spent and received.
  expect(parseTxn("Refund of Rs 200 credited to a/c XX12")).not.toHaveProperty("reference");
  expect(spent("Refund of Rs 200 credited to a/c XX12", "Refund of Rs 350 credited to a/c XX12")).toContain("Received: ₹550 in 2.");
  expect(spent("Rs 900 debited from a/c XX1 IMPS Ref No. 77", "Rs 900 credited to a/c XX2 IMPS Ref No. 77")).toContain("₹900 in 1 payments. Received: ₹900 in 1.");
});

test("file tools refuse links that aren't chat files and formats they can't make", async () => {
  expect((await tool("image_convert", { file: "/api/files/nope.png", to: "jpg" })).result).toMatch(/^Error: no file/);
  expect((await tool("image_convert", { file: upload("dot.png", PNG), to: "bmp" })).result).toMatch(/^Error: can't convert to "bmp"/);
  expect((await tool("pdf_tool", { action: "pages", files: [upload("a.pdf", "x")], pages: "1;rm -rf" })).result).toMatch(/isn't a page list/);
  expect((await tool("media_tool", { action: "trim", file: upload("a.mp4", "x"), start: "1:00; reboot" })).result).toMatch(/isn't a time/);
  expect((await tool("download", { url: "file:///etc/passwd" })).result).toMatch(/only http and https/);
});

test.skipIf(!has("python3"))("zip and unzip round-trip, with names kept and duplicate names told apart", async () => {
  const a = upload("notes.txt", "hello"), b = upload("notes.txt", "world");
  const z = await tool("archive_tool", { action: "zip", files: [a, b], name: "both" });
  expect(z.files[0].name).toBe("both.zip");
  const u = await tool("archive_tool", { action: "unzip", files: [z.files[0].url] });
  expect(u.files.map((f) => f.name).sort()).toEqual(["notes-2.txt", "notes.txt"]);
  expect(u.files.map((f) => readFileSync(fileAt(f.url)!.path, "utf8")).sort()).toEqual(["hello", "world"]);
  expect((await tool("archive_tool", { action: "unzip", files: [a] })).result).toMatch(/^Error/);
});

test.skipIf(!has("python3"))("CSV to xlsx makes a real workbook", async () => {
  const { files } = await tool("spreadsheet", { action: "to_xlsx", file: upload("spend.csv", 'Payee,Amount\nSwiggy,"1,250.50"\n<Uber & co>,300\n') });
  expect(files[0].name).toBe("spend.xlsx");
  const zip = await tool("archive_tool", { action: "unzip", files: [files[0].url] });
  const sheet = zip.files.find((f) => f.name === "sheet1.xml")!;
  const xml = readFileSync(fileAt(sheet.url)!.path, "utf8");
  expect(xml).toContain("<v>1250.5</v>");
  expect(xml).toContain("&lt;Uber &amp; co&gt;");
});

test.skipIf(!has("ffmpeg"))("media: a test clip becomes a GIF and an MP3", async () => {
  const clip = join(dir, "files", `${Date.now()}-clip.mp4`);
  Bun.spawnSync(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10", "-f", "lavfi", "-i", "sine=duration=2", "-shortest", "-c:v", "libx264", "-c:a", "aac", clip]);
  const url = `/api/files/${encodeURIComponent(clip.split("/").at(-1)!)}`;
  const gif = await tool("media_tool", { action: "gif", file: url, end: "1" });
  expect(gif.files[0].name).toBe("clip.gif");
  const mp3 = await tool("media_tool", { action: "audio", file: url });
  expect(mp3.files[0].name).toBe("clip.mp3");
  expect(mp3.files[0].size).toBeGreaterThan(1000);
});

test.skipIf(!has("vips"))("image_convert turns a PNG into a JPEG", async () => {
  const { files } = await tool("image_convert", { file: upload("dot.png", PNG), to: "jpeg", max_size: 64 });
  expect(files[0].name).toBe("dot.jpg");
  const bytes = readFileSync(fileAt(files[0].url)!.path);
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
});
