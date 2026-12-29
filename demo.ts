// Screenshots only: a gorkd full of made-up jobs, in memory.
import { openDb } from "./db";
import { noteProgress } from "./jobs";
import { createServer } from "./main";
import { approvals, running } from "./shell";
import { events } from "./tasks";
process.env.GORK_MODELS_URL = "http://127.0.0.1:1";
const db = openDb(":memory:", { starters: true });
const H = 3600_000, now = Date.now();
const sql = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const skill = (name: string, use_for: string, persona: string, color: string, icon: string, skills: string[], enabled = true) =>
  db.createBot({ name, persona, use_for, color, icon, skills, enabled, tone: "#FF9F5A", shape: "circle", mood: "happy", character: "none", autonomy: "balanced", auto_mode: false, model: null } as any);
for (const b of db.bots()) db.deleteBot(b.id);
const trips = skill("Trips", "Flights, stays, full prices", "You are Trips. Prefer flights that leave before noon. Compare prices with a 23 kg bag included. Check dates against the calendar first. Stay within 10 minutes' walk of a station.", "brown", "globe", ["browser", "payments", "calendar"]);
const mail = skill("Mail", "Sort, draft and send", "You are Mail. Keep replies short and friendly. Always show a draft before sending.", "purple", "mail", ["email"]);
const lab = skill("Homelab", "Your machines and backups", "You are Homelab. Run read-only checks freely, and say why before anything that changes a machine.", "slate", "server", ["machines"]);
const plan = skill("Planner", "Calendar and reminders", "You are Planner. Keep evenings free unless told otherwise.", "magenta", "calendar", ["calendar", "reminders"]);
skill("Shopping", "Groceries and refills", "You are Shopping. Reorder the usual brands.", "orange", "bag", ["browser"], false);
function job(title: string, bot: any, ago: number, msgs: [("user" | "assistant"), string, any?, number?][], task = "") {
  const c = db.createConversation("gork", title);
  const h = bot && db.createConversation(bot.id, task || title, false, c.id);
  msgs.forEach(([role, text, meta, back], i) => {
    const d = role === "assistant" && h && i === msgs.findIndex((m) => m[0] === "assistant") ? { delegations: [{ id: "d" + c.id, bot: bot.id, task: task || title, conversation_id: h.id, result: "Done" }] } : {};
    const m = db.addMessage(c.id, role, text, { ...d, ...meta });
    at("messages", m.id, now - ago - (back ?? (msgs.length - 1 - i) * 4 * 60_000));
  });
  at("conversations", c.id, now - ago - (msgs[0]![3] ?? msgs.length * 4 * 60_000));
  return { c, h: h || c };
}
import { Database } from "bun:sqlite";
const handle: Database = (globalThis as any).__db;
function at(table: string, id: number, ms: number) { handle.run(`UPDATE ${table} SET created_at = ? WHERE id = ?`, [sql(ms), id]); }
const M = 60_000, day = 24 * H;
const start = new Date(); start.setHours(0, 0, 0, 0);
const today = (h: number) => Math.max(M, now - (start.getTime() + h * H));

job("Dentist on Thursday", plan, 9 * day, [["user", "Move my dentist appointment to Thursday"], ["assistant", "Moved to Thursday at 4:30 PM. It's on your calendar."]]);
job("Birthday ideas for Sam", null, day + 3 * H, [["user", "Gift ideas for Sam, under ₹3,000"], ["assistant", "Three that fit: a pour-over set, a trail map print, or a film camera workshop."]]);
const back = job("Check the backups", lab, today(2), [["user", "Check the backups"], ["assistant", "All 4 plans finished. The oldest snapshot is 6 hours old."]]);
job("Sum up my inbox", mail, today(8), [["user", "Sum up my inbox"], ["assistant", "14 new, 3 need a reply: the lease, Priya's invoice and the school form."]]);
const disk = job("nas is 91% full", lab, 35 * M, [["user", "The nas is almost full. What's using it?"], ["assistant", "The quickest safe win is old Docker images: 38 GB that no container uses.", { shell: [
  { id: "s1", command: "df -h", reason: "Check free space", status: "done", exit_code: 0, output: "/dev/md0 2.0T 1.82T 91% /volume1" },
  { id: "s2", command: "du -sh /volume1/*", reason: "See what's big", status: "done", exit_code: 0, output: "1.1T photos\n520G backups" },
  { id: "s3", command: "docker images", reason: "List images", status: "done", exit_code: 0, output: "23 unused" }] }]]);
const receipts = job("Old receipts to Drive", mail, 6 * M, [["user", "File last year's receipts from my mail into Drive"]]);
const steps = [{ title: "Find flights", status: "done" }, { title: "Book the flight", status: "doing" }, { title: "Shortlist stays near Ueno", status: "pending" }, { title: "Put it on the calendar", status: "pending" }];
const tokyo = job("Tokyo in March", trips, 3 * M, [
  ["user", "Tokyo 12 to 19 March. Flights under ₹65,000 and a place near Ueno."],
  ["assistant", "I compared 38 flights. Both of these include a 23 kg bag:\n\n| Flight | Leaves | Time | Price |\n|---|---|---|---|\n| Direct | 7:10 AM | 8h 10m | ₹61,400 |\n| One stop | 11:35 PM | 14h 25m | ₹52,900 |\n\nWhich one?", { files: [{ name: "Flight options.pdf", url: "/api/files/a", size: 84200 }] }],
  ["user", "The direct one"],
  ["assistant", "Seat 24A is picked, by the window and away from the wing. I'll book once you say yes to the payment.", { plan: steps }],
], "Find and book flights to Tokyo");
running.set(tokyo.c.id, new AbortController()); // a reply that waits for an OK is still running
noteProgress(tokyo.c.id, { plan: steps as any });
const pay = approvals.request({ bot_id: trips.id, bot_name: "Trips", conversation_id: tokyo.h.id, kind: "payment", command: "Pay ₹61,400 to Example Air\nCard: Visa ending 4242", reason: "Book the direct flight" });
// What the model would do next, scripted: nothing is really paid or booked.
pay.answer.then(async (ok) => {
  await Bun.sleep(300);
  if (!ok) { running.delete(tokyo.c.id); db.addMessage(tokyo.c.id, "assistant", "Okay, I haven't paid. The seat is held until 6:00 PM."); return void events.emit({ type: "chats_changed" }); }
  running.set(tokyo.c.id, new AbortController());
  noteProgress(tokyo.c.id, { step: { label: "Booking the flight", status: "running" } });
  events.emit({ type: "chats_changed" });
  await Bun.sleep(3500);
  running.delete(tokyo.c.id);
  db.addMessage(tokyo.c.id, "assistant", "Booked. You leave on 12 March at 7:10 AM, seat 24A, for ₹61,400. Next I'll shortlist places to stay near Ueno.", {
    plan: steps.map((s, i) => ({ ...s, status: i < 2 ? "done" : i === 2 ? "doing" : "pending" })), files: [{ name: "Booking confirmation.pdf", url: "/api/files/b", size: 48100 }] } as any);
  events.emit({ type: "chats_changed" });
});
approvals.request({ bot_id: lab.id, bot_name: "Homelab", conversation_id: disk.h.id, command: "ssh nas docker image prune -a", reason: "Removes 23 images no container uses. They download again when needed." } as any);
running.set(receipts.c.id, new AbortController());
noteProgress(receipts.c.id, { step: { label: "Filed 112 of 240 receipts", status: "running" } });

const task = (bot: any, title: string, prompt: string, cron: string, inMs: number, marks: string, action = "run", enabled = 1) => {
  const r = handle.query("INSERT INTO tasks (bot_id,title,prompt,action,cron,next_run_at,created_at,enabled) VALUES (?,?,?,?,?,?,?,?) RETURNING id").get(bot.id, title, prompt, action, cron, now + inMs, now - 30 * day, enabled) as any;
  [...marks].forEach((m, i) => { const t = now - (marks.length - i) * day; handle.run("INSERT INTO task_runs (task_id,started_at,finished_at,status,summary,quiet) VALUES (?,?,?,?,?,?)", [r.id, t, t + 40_000, m === "x" ? "error" : "ok", m === "x" ? "The nas didn't answer" : "All good", m === "-" ? 1 : 0]); });
  return r.id;
};
const next = (h: number, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); if (d.getTime() < now) d.setDate(d.getDate() + 1); return d.getTime() - now; };
task(plan, "Call Mom", "Call Mom", "0 18 * * 2", next(18), "oooooooooo", "remind");
task(lab, "Check the backups", "Check every backup plan finished", "0 2 * * *", next(2), "ooooxooooo");
task(mail, "Sum up my inbox", "Sum up what's new in my inbox", "0 8 * * *", next(8), "oooooooooo");
task(trips, "Tokyo fare under ₹55,000", "Watch the Tokyo fare", "0 */6 * * *", next(12), "------o---");
task(mail, "Unsubscribe sweep", "Unsubscribe from what I never read", "0 9 1 * *", 3 * day, "oo-o-oo--o", "run", 0);
db.setSetting("memories", JSON.stringify([{ id: 1, text: "Window seats, away from the wing." }, { id: 2, text: "Vegetarian." }]));
const s = createServer(db, { hostname: "127.0.0.1", port: Number(process.env.GORK_PORT ?? 7801), scheduler: false });
console.log("demo", s.url.href);
