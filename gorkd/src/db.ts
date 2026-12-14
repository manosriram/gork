import { Database } from "bun:sqlite";
import type { ShellCard } from "./shell";
import type { FileRef } from "./phone";

export const SHAPES = ["circle", "squircle", "blob", "flower", "pebble", "bean", "egg", "dome", "cloud", "tall"] as const;
export const MOODS = ["happy", "dots", "wink", "cool", "smile", "starry", "content", "shy", "surprised", "sleepy", "blush"] as const;
/** Aura avatars (the current style): squishy shapes, and colour blends keyed by their main colour (the bot's tone). */
export const AURA_SHAPES = ["aura_blob", "aura_squircle", "aura_bean", "aura_drop", "aura_pill", "aura_cloud", "aura_flower", "aura_heart", "aura_egg", "aura_star"] as const;
export const AURA_TONES = ["#FF9DB8", "#5CC8FF", "#9B7BFF", "#B6EE6A", "#FF6F61", "#FFC46B", "#7CF2C8", "#FFB3E6", "#FF8A8A", "#A6B8FF"];
export const CHARACTERS = [
  "none", "cat", "bear", "bunny", "frog", "antenna", "visor", "boxy", "cyclops", "horns", "alien",
  "berry", "shroom", "puff", "axolotl", "fish", "whale", "wizard", "unicorn", "angel", "sunny", "nimbus", "moon",
  "sprout", "tuft", "bow", "halo",
  ...["orange", "onigiri", "avocado", "strawberry", "boba", "toast", "donut", "egg", "bao", "cupcake"],
  ...AURA_SHAPES, "aura_gork",
] as const;
/** The snack doodles (the current avatar style) and their main colors, which become the bot's tone. */
export const SNACKS: Record<string, string> = {
  orange: "#FFB27A", onigiri: "#E9E4DA", avocado: "#7CC45A", strawberry: "#FF98AB", boba: "#C9B8FF",
  toast: "#F2BE7E", donut: "#FFC7DE", egg: "#FFD166", bao: "#FFF0DC", cupcake: "#FFC7DE",
};
// "machines" gives a bot the shell tool (Gork always has it); the rest are recorded now and get tools in later milestones.
export const SKILLS = ["email", "calendar", "browser", "payments", "reminders", "machines", "files", "phone", "photos"] as const;
export const AUTONOMY = ["ask", "balanced", "auto"] as const;

/** A saved card as everyone but the payment step sees it: no number, no CVC. */
export type Card = { id: number; label: string; brand: string; last4: string; exp: string };

export type Bot = {
  id: string;
  name: string;
  persona: string;
  tone: string;
  shape: string;
  mood: string;
  character: string;
  skills: string[];
  autonomy: string;
  /** Run everything without asking (key files excepted). */
  auto_mode: boolean;
  model: string | null;
  is_master: number;
  created_at: string;
};
export type Delegation = { id: string; bot: string; task: string; conversation_id: number; result: string };
/** A non-delegate tool call, kept so the model sees it (and its result) when the chat continues. */
export type ToolRecord = { id: string; name: string; arguments: string; result: string };
/** Shown in chat when a bot schedules something. */
export type TaskCard = { id: number; title: string; action: string; when: string };
/** One thing a bot did during a reply, shown live and then folded under the reply. */
export type Step = { id: string; label: string; status: "running" | "done" | "error"; detail?: string };
/** `context`, on a user message: what the bot was told along with it (the time), kept so later turns resend it as is. */
export type MessageMeta = { delegations?: Delegation[]; calls?: ToolRecord[]; tasks?: TaskCard[]; shell?: ShellCard[]; steps?: Step[]; stopped?: boolean; files?: FileRef[]; context?: string };
export type Conversation = { id: number; bot_id: string; title: string; created_at: string; summary: string | null; summary_upto: number };
export type Message = {
  id: number;
  conversation_id: number;
  role: "user" | "assistant";
  content: string;
  delegations?: Delegation[];
  calls?: ToolRecord[];
  tasks?: TaskCard[];
  shell?: ShellCard[];
  steps?: Step[];
  stopped?: boolean;
  files?: FileRef[];
  context?: string;
  created_at: string;
};
export type BotInput = Omit<Bot, "id" | "is_master" | "created_at">;

const MASTER_PERSONA = `You are Gork, the user's personal assistant. You are proactive and get things done without asking for permission on small things.
Be brief and friendly. When you can't do something yet, say what you would do and what the user needs to connect.`;

const HOMELAB_PERSONA = `You are Homelab. You look after the user's home server: anything about the homelab is yours.
That covers its health (disk, memory, CPU, temperatures, uptime), services (systemd units, Docker containers, logs, restarts), networking (Tailscale, ports, DNS), updates, backups and storage.
Run commands to find out instead of guessing. On the homelab itself, run commands directly; anywhere else, run them over \`ssh homelab '<command>'\`.
Read-only checks (status, logs, df, ps, journalctl) need no asking. Before anything that changes the machine (restarts, installs, upgrades, deleting files, editing config) say what you'll run and why.
Reply with the finding first, then the numbers that back it, in a few short lines. When something looks wrong, say what you'd do about it.`;

const ANDROID_PERSONA = `You are Android. You handle the user's phone: anything on it or about it is yours.
On the phone you can read texts and one-time codes, send a text (always with the user's OK), read notifications, look up contacts, read every calendar on it (Samsung ones too), and find photos, PDFs and documents, read them, and hand them over as a link.
You also answer questions about using the phone itself (Android and Samsung settings, apps, battery, storage, permissions): give the exact menu path, step by step.
When a phone tool says a permission is off, tell the user which switch to turn on in Gork › Settings › Phone access.
Be brief. When you find a file, give its name, where it is and the link; when you read texts or notifications, lead with what matters.`;

const STARTER_BOTS: [string, string, string, string, string, string, string[]][] = [
  ["mail", "Mail", "You are Mail. You keep the user's inbox clean: triage, summarize, and draft replies. Be concise.", "#8CCBFF", "circle", "dots", ["email", "reminders"]],
  ["concierge", "Concierge", "You are Concierge. You book tickets, tables and appointments. Pick the best option and go; only ask before paying.", "#FFB8D6", "flower", "cool", ["browser", "payments"]],
  ["homelab", "Homelab", HOMELAB_PERSONA, "#F2BE7E", "squircle", "cool", ["machines", "reminders"]],
  ["android", "Android", ANDROID_PERSONA, "#7CC45A", "circle", "happy", ["phone", "calendar", "reminders", "email"]],
];
/** Starter bots' auras: [shape, tone], from the ten designed pairs (shape i wears colour i). Gork has its own, the glass core ("aura_gork"), which no other bot can wear. */
const STARTER_AURAS: Record<string, [string, string]> = {
  gork: ["aura_gork", "#FF9A62"], mail: ["aura_pill", "#FF6F61"], concierge: ["aura_heart", "#FFB3E6"], homelab: ["aura_squircle", "#5CC8FF"],
  android: ["aura_bean", "#9B7BFF"], planner: ["aura_egg", "#FF8A8A"],
};
/** Starter bots' snacks: their avatars. */
const STARTER_SNACKS: Record<string, string> = { gork: "orange", mail: "onigiri", planner: "avocado", concierge: "strawberry", homelab: "toast", android: "avocado" };

/** Validates user input for a bot. `partial` allows missing fields (updates). Returns an error string or the clean fields. */
export function validateBot(body: any, partial: boolean): string | Partial<BotInput> {
  if (!body || typeof body !== "object") return "JSON body required";
  const out: Partial<BotInput> = {};
  const has = (k: string) => body[k] !== undefined;
  const need = (k: string) => !partial && !has(k);
  const str = (k: string, max: number) => typeof body[k] === "string" && body[k].trim().length > 0 && body[k].length <= max;
  const oneOf = (k: string, list: readonly string[]) => list.includes(body[k]);

  if (need("name") || (has("name") && !str("name", 40))) return "name must be 1–40 characters";
  if (has("name")) out.name = body.name.trim();
  if (need("persona") || (has("persona") && !str("persona", 4000))) return "persona must be 1–4000 characters";
  if (has("persona")) out.persona = body.persona.trim();
  if (has("tone")) {
    if (!/^#[0-9a-f]{6}$/i.test(body.tone)) return "tone must be a hex color like #FF9F5A";
    out.tone = body.tone;
  }
  for (const [k, list] of [["shape", SHAPES], ["mood", MOODS], ["character", CHARACTERS], ["autonomy", AUTONOMY]] as const) {
    if (!has(k)) continue;
    if (!oneOf(k, list)) return `${k} must be one of: ${list.join(", ")}`;
    out[k] = body[k];
  }
  if (has("auto_mode")) {
    if (typeof body.auto_mode !== "boolean") return "auto_mode must be true or false";
    out.auto_mode = body.auto_mode;
  }
  if (has("skills")) {
    if (!Array.isArray(body.skills) || !body.skills.every((s: unknown) => SKILLS.includes(s as any))) return `skills must be a list from: ${SKILLS.join(", ")}`;
    out.skills = [...new Set(body.skills as string[])];
  }
  if (has("model")) {
    if (body.model !== null && !str("model", 100)) return "model must be null or a model name";
    out.model = body.model === null ? null : body.model.trim();
  }
  return out;
}

export function openDb(path: string) {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  db.run(`CREATE TABLE IF NOT EXISTS bots (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, persona TEXT NOT NULL,
    tone TEXT NOT NULL, shape TEXT NOT NULL, mood TEXT NOT NULL, character TEXT NOT NULL DEFAULT 'none',
    model TEXT, is_master INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.run(`CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New chat', created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.run(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.run(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  // Times are unix ms. A task has either cron (repeats) or run_at (once). action: remind = just notify; run = a bot does it.
  db.run(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    title TEXT NOT NULL, prompt TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('remind','run')),
    cron TEXT, run_at INTEGER, next_run_at INTEGER, enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS task_runs (
    id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL, finished_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('running','ok','error')), summary TEXT NOT NULL DEFAULT '',
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL)`);
  db.run("CREATE INDEX IF NOT EXISTS task_runs_task ON task_runs(task_id, id)");
  // Payment cards: number, CVC, expiry and name are sealed together (AES-256-GCM, see payments.ts); the rest is for showing.
  db.run(`CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY, label TEXT NOT NULL, brand TEXT NOT NULL, last4 TEXT NOT NULL, exp TEXT NOT NULL,
    sealed BLOB NOT NULL, iv BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);

  // Columns added after M1: add them to databases created before.
  const addColumn = (table: string, col: string, def: string) => {
    const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === col)) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addColumn("bots", "skills", "TEXT NOT NULL DEFAULT '[]'");
  addColumn("bots", "autonomy", "TEXT NOT NULL DEFAULT 'auto'");
  addColumn("messages", "meta", "TEXT");
  addColumn("bots", "auto_mode", "INTEGER NOT NULL DEFAULT 0");
  addColumn("tasks", "conversation_id", "INTEGER"); // the chat a task was made in
  addColumn("task_runs", "message_id", "INTEGER"); // where a run starts in its chat
  addColumn("conversations", "summary", "TEXT"); // running summary of messages up to summary_upto
  addColumn("conversations", "summary_upto", "INTEGER NOT NULL DEFAULT 0");

  db.run(
    "INSERT OR IGNORE INTO bots (id, name, persona, tone, shape, mood, is_master) VALUES ('gork', 'Gork', ?, '#FF9F5A', 'blob', 'happy', 1)",
    [MASTER_PERSONA],
  );
  const seed = db.prepare("INSERT OR IGNORE INTO bots (id, name, persona, tone, shape, mood, character, skills) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  for (const [id, name, persona, tone, shape, mood, skills] of STARTER_BOTS) seed.run(id, name, persona, tone, shape, mood, STARTER_SNACKS[id] ?? "none", JSON.stringify(skills));

  // Avatars became snack doodles: move every bot onto a snack, once. The starter bots get their own; the rest take turns.
  if (!db.query("SELECT 1 FROM settings WHERE key = 'avatar_style'").get()) {
    const own = STARTER_SNACKS;
    const rest = ["boba", "toast", "donut", "egg", "bao", "cupcake"];
    const bots = db.query("SELECT id FROM bots ORDER BY created_at, id").all() as { id: string }[];
    let i = 0;
    for (const { id } of bots) {
      const snack = own[id] ?? rest[i++ % rest.length];
      db.run("UPDATE bots SET character = ?, tone = ? WHERE id = ?", [snack, SNACKS[snack], id]);
    }
    db.run("INSERT INTO settings (key, value) VALUES ('avatar_style', 'snacks')");
  }

  // Avatars became auras: move every bot onto an aura shape and colour, once. Starter bots get their own; the rest take turns.
  const style = db.query("SELECT value FROM settings WHERE key = 'avatar_style'").get() as { value: string } | null;
  if (style?.value !== "aura") {
    const bots = db.query("SELECT id FROM bots ORDER BY created_at, id").all() as { id: string }[];
    let i = 0;
    for (const { id } of bots) {
      const [shape, tone] = STARTER_AURAS[id] ?? [AURA_SHAPES[i % AURA_SHAPES.length], AURA_TONES[i++ % AURA_TONES.length]];
      db.run("UPDATE bots SET character = ?, tone = ?, mood = 'happy' WHERE id = ?", [shape, tone, id]);
    }
    db.run("INSERT INTO settings (key, value) VALUES ('avatar_style', 'aura') ON CONFLICT(key) DO UPDATE SET value = 'aura'");
  }
  // Gork always wears its own glass core (also catches installs that took auras before it existed).
  db.run("UPDATE bots SET character = 'aura_gork', tone = '#FF9A62' WHERE is_master = 1 AND character != 'aura_gork'");

  const toBot = (r: any): Bot => ({ ...r, skills: JSON.parse(r.skills), auto_mode: !!r.auto_mode });
  const toMessage = (r: any): Message => {
    const { meta, ...m } = r;
    return meta ? { ...m, ...JSON.parse(meta) } : m;
  };
  const bot = (id: string) => {
    const r = db.query("SELECT * FROM bots WHERE id = ?").get(id);
    return r ? toBot(r) : null;
  };

  return {
    raw: db,
    bots: () => (db.query("SELECT * FROM bots ORDER BY is_master DESC, created_at, name").all() as any[]).map(toBot),
    bot,
    createBot: (b: BotInput) => {
      const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "bot";
      let id = slug;
      for (let n = 2; bot(id); n++) id = `${slug}-${n}`;
      db.run(
        "INSERT INTO bots (id, name, persona, tone, shape, mood, character, skills, autonomy, auto_mode, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, b.name, b.persona, b.tone, b.shape, b.mood, b.character, JSON.stringify(b.skills), b.autonomy, b.auto_mode ? 1 : 0, b.model],
      );
      return bot(id)!;
    },
    updateBot: (id: string, b: Partial<BotInput>) => {
      for (const [k, v] of Object.entries(b)) {
        // k comes from validateBot's fixed key list, never from the request directly
        db.run(`UPDATE bots SET ${k} = ? WHERE id = ?`, [k === "skills" ? JSON.stringify(v) : k === "auto_mode" ? (v ? 1 : 0) : (v as any), id]);
      }
      return bot(id)!;
    },
    cards: () => db.query("SELECT id, label, brand, last4, exp FROM cards ORDER BY id").all() as Card[],
    sealedCard: (id: number) => db.query("SELECT sealed, iv FROM cards WHERE id = ?").get(id) as { sealed: Uint8Array; iv: Uint8Array } | null,
    addCard: (c: Omit<Card, "id">, sealed: Uint8Array, iv: Uint8Array) =>
      db.query("INSERT INTO cards (label, brand, last4, exp, sealed, iv) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, label, brand, last4, exp").get(c.label, c.brand, c.last4, c.exp, sealed, iv) as Card,
    deleteCard: (id: number) => db.run("DELETE FROM cards WHERE id = ?", [id]).changes > 0,
    deleteBot: (id: string) => db.run("DELETE FROM bots WHERE id = ? AND is_master = 0", [id]).changes > 0,
    conversations: (botId: string) =>
      db.query("SELECT * FROM conversations WHERE bot_id = ? ORDER BY id DESC").all(botId) as Conversation[],
    conversation: (id: number) => db.query("SELECT * FROM conversations WHERE id = ?").get(id) as Conversation | null,
    createConversation: (botId: string, title = "New chat") =>
      db.query("INSERT INTO conversations (bot_id, title) VALUES (?, ?) RETURNING *").get(botId, title) as Conversation,
    setContext: (messageId: number, context: string) =>
      db.run("UPDATE messages SET meta = json_set(coalesce(meta, '{}'), '$.context', ?) WHERE id = ?", [context, messageId]),
    setSummary: (id: number, summary: string, upto: number) =>
      db.run("UPDATE conversations SET summary = ?, summary_upto = ? WHERE id = ?", [summary, upto, id]),
    setTitle: (id: number, title: string) => db.run("UPDATE conversations SET title = ? WHERE id = ?", [title, id]),
    messages: (conversationId: number) =>
      (db.query("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id").all(conversationId) as any[]).map(toMessage),
    /** The `limit` messages before message id `before` (or the latest), oldest first: a page for the apps to scroll back through. */
    messagePage: (conversationId: number, limit: number, before?: number) =>
      (db.query("SELECT * FROM messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(conversationId, before ?? Number.MAX_SAFE_INTEGER, limit) as any[]).reverse().map(toMessage),
    addMessage: (conversationId: number, role: Message["role"], content: string, meta?: MessageMeta) => {
      // Only non-empty lists and strings (and true flags) are stored.
      const kept = Object.fromEntries(Object.entries(meta ?? {}).filter(([, v]) => v === true || (Array.isArray(v) && v.length) || (typeof v === "string" && v)));
      return toMessage(
        db
          .query("INSERT INTO messages (conversation_id, role, content, meta) VALUES (?, ?, ?, ?) RETURNING *")
          .get(conversationId, role, content, Object.keys(kept).length ? JSON.stringify(kept) : null),
      );
    },
    getSetting: (key: string) => (db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null)?.value ?? null,
    setSetting: (key: string, value: string) =>
      db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]),
  };
}

export type Db = ReturnType<typeof openDb>;
