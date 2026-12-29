import { Database } from "bun:sqlite";
import type { ShellCard } from "./shell";
import type { FileRef } from "./phone";

export const SHAPES = ["circle", "squircle", "blob", "flower", "pebble", "bean", "egg", "dome", "cloud", "tall", "capsule", "hexagon", "droplet"] as const;
export const MOODS = ["happy", "dots", "wink", "cool", "smile", "starry", "content", "shy", "surprised", "sleepy", "blush"] as const;
/** Aura avatars (an earlier style), still accepted from older apps. */
export const AURA_SHAPES = ["aura_blob", "aura_squircle", "aura_bean", "aura_drop", "aura_pill", "aura_cloud", "aura_flower", "aura_heart", "aura_egg", "aura_star"] as const;
/** Block characters (the current style): cubes drawn by the apps, in their order. Gork wears block_screen, which no other bot can. */
export const BLOCKS = ["block_cube", "block_obsidian", "block_dozy", "block_sunny", "block_cat", "block_beacon", "block_pilot",
  "block_screen", "block_cyclops", "block_specs", "block_serious", "block_wink", "block_moustache", "block_bunny",
  "block_tophat", "block_cap", "block_sprout", "block_headset", "block_robot", "block_slit", "block_wow", "block_grin",
  "block_starry", "block_scanner", "block_freckles", "block_crown", "block_piggy", "block_dice", "block_lovestruck",
  "block_dizzy", "block_derp", "block_cheeky", "block_unibrow", "block_googly", "block_nerd", "block_count", "block_clown",
  "block_party", "block_mohawk", "block_smug", "block_nervous", "block_ouch", "block_diver", "block_dapper", "block_pirate",
  "block_smooch", "block_snoozy", "block_melty", "block_propeller", "block_sandwich"] as const;
export const GORK_BLOCK = "block_screen";
/** Gork's light blue (the apps' Sky): no other bot may wear it. */
export const GORK_TONE = "#98C6F5";
/** Gork's character before block_screen: given to whichever bot wore block_screen, so the two swap. */
const OLD_GORK_BLOCK = "block_obsidian";
export const CHARACTERS = [
  "none", "cat", "bear", "bunny", "frog", "antenna", "visor", "boxy", "cyclops", "horns", "alien",
  "berry", "shroom", "puff", "axolotl", "fish", "whale", "wizard", "unicorn", "angel", "sunny", "nimbus", "moon",
  "sprout", "tuft", "bow", "halo",
  ...["orange", "onigiri", "avocado", "strawberry", "boba", "toast", "donut", "egg", "bao", "cupcake"],
  ...AURA_SHAPES, "aura_gork",
  ...BLOCKS,
] as const;
// "machines" gives a bot the shell tool (Gork always has it); the rest are recorded now and get tools in later milestones.
export const SKILLS = ["email", "calendar", "browser", "payments", "reminders", "machines", "files", "google", "phone", "photos", "tools", "swiggy"] as const;
export const AUTONOMY = ["ask", "balanced", "auto"] as const;
/** The colours a skill (a bot, in the apps' words) can wear, in the order new ones get them. The Mac app has their hexes (SkillIcon.swift).
 *  Blue is Gork's, yellow means "needs you", teal-green "on or done" and red "failed", so none of those is here. */
export const COLORS = ["purple", "orange", "green", "magenta", "brown", "plum", "olive", "slate", "grape", "charcoal"] as const;
export const ICONS = ["mail", "calendar", "globe", "bag", "card", "bell", "server", "folder", "doc", "phone", "photo", "wrench", "food", "chart", "heart", "book", "code", "spark"] as const;
const STARTER_COLORS: Record<string, string> = { mail: "purple", homelab: "orange", android: "green", planner: "brown", concierge: "plum" };

/** The first colour nobody wears; once all are taken, the least worn. */
export function nextColor(used: string[]): string {
  const n = (c: string) => used.filter((u) => u === c).length;
  return COLORS.reduce((a, b) => (n(b) < n(a) ? b : a));
}
/** An icon for a skill that has none picked, from its most telling tool. */
export function iconFor(skills: string[]): string {
  const by = { swiggy: "food", payments: "bag", photos: "photo", machines: "server", phone: "phone", email: "mail", files: "folder", google: "doc", calendar: "calendar", browser: "globe", tools: "wrench", reminders: "bell" };
  return Object.entries(by).find(([k]) => skills.includes(k))?.[1] ?? "spark";
}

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
  /** On an agent CLI (Claude Code, Antigravity, OpenCode): may use the CLI's own tools (files, shell, web). */
  native_tools: boolean;
  model: string | null;
  /** What Gork uses it for, in a few words. Empty: the apps take it from the persona. */
  use_for: string;
  /** Off: Gork never uses it, its chats take no messages and its task runs fail. */
  enabled: boolean;
  color: string;
  icon: string;
  is_master: number;
  created_at: string;
};
export type Delegation = { id: string; bot: string; task: string; conversation_id: number; result: string; part?: boolean };
/** A non-delegate tool call, kept so the model sees it (and its result) when the chat continues. */
export type ToolRecord = { id: string; name: string; arguments: string; result: string };
/** Shown in chat when a bot schedules something. */
export type TaskCard = { id: number; title: string; action: string; when: string };
/** One thing a bot did during a reply, shown live and then folded under the reply. */
export type Step = { id: string; label: string; status: "running" | "done" | "error"; detail?: string };
/** `context`, on a user message: what the bot was told along with it (the time), kept so later turns resend it as is. */
/** `plan`: the checklist a bot kept with update_plan, as it stood at the end. */
export type PlanStep = { title: string; status: "pending" | "doing" | "done" };
export type MessageMeta = { delegations?: Delegation[]; calls?: ToolRecord[]; tasks?: TaskCard[]; shell?: ShellCard[]; steps?: Step[]; stopped?: boolean; files?: FileRef[]; context?: string; plan?: PlanStep[] };
export type Conversation = { id: number; bot_id: string; title: string; created_at: string; summary: string | null; summary_upto: number; incognito: number };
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
  plan?: PlanStep[];
  created_at: string;
};
type Look = "use_for" | "enabled" | "color" | "icon" | "native_tools"; // filled in by createBot when left out
export type BotInput = Omit<Bot, "id" | "is_master" | "created_at" | Look> & Partial<Pick<Bot, Look>>;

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
/** Starter bots' characters. */
const STARTER_BLOCKS: Record<string, string> = { gork: GORK_BLOCK, mail: "block_cube", concierge: "block_dapper", homelab: "block_beacon", android: "block_robot", planner: "block_specs" };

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
    if (body.tone.toUpperCase() === GORK_TONE) return "light blue is Gork's own colour: pick another";
    out.tone = body.tone;
  }
  for (const [k, list] of [["shape", SHAPES], ["mood", MOODS], ["character", CHARACTERS], ["autonomy", AUTONOMY], ["color", COLORS], ["icon", ICONS]] as const) {
    if (!has(k)) continue;
    if (!oneOf(k, list)) return `${k} must be one of: ${list.join(", ")}`;
    out[k] = body[k];
  }
  if (has("auto_mode")) {
    if (typeof body.auto_mode !== "boolean") return "auto_mode must be true or false";
    out.auto_mode = body.auto_mode;
  }
  if (has("enabled")) {
    if (typeof body.enabled !== "boolean") return "enabled must be true or false";
    out.enabled = body.enabled;
  }
  if (has("native_tools")) {
    if (typeof body.native_tools !== "boolean") return "native_tools must be true or false";
    out.native_tools = body.native_tools;
  }
  if (has("use_for")) {
    if (typeof body.use_for !== "string" || body.use_for.length > 120) return "use_for must be at most 120 characters";
    out.use_for = body.use_for.trim();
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

/** `starters`: also add the starter bots (tests and the benchmark). gorkd itself never does: the user's bots are
 *  what's in the database, even none, and a deleted bot stays deleted. */
export function openDb(path: string, { starters = false } = {}) {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA secure_delete = ON"); // deleted rows (an erased incognito chat) are zeroed in the file, not just unlinked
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
  db.run("CREATE INDEX IF NOT EXISTS task_runs_started ON task_runs(started_at)");
  db.run("CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation_id, id)");
  // Payment cards: number, CVC, expiry and name are sealed together (AES-256-GCM, see payments.ts); the rest is for showing.
  db.run(`CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY, label TEXT NOT NULL, brand TEXT NOT NULL, last4 TEXT NOT NULL, exp TEXT NOT NULL,
    sealed BLOB NOT NULL, iv BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);

  // What waits for the user's answer, so a restart can say so (shell.ts).
  db.run("CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, data TEXT NOT NULL)");

  // Columns added after M1: add them to databases created before.
  const addColumn = (table: string, col: string, def: string) => {
    const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === col)) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addColumn("bots", "skills", "TEXT NOT NULL DEFAULT '[]'");
  addColumn("bots", "autonomy", "TEXT NOT NULL DEFAULT 'auto'");
  addColumn("messages", "meta", "TEXT");
  addColumn("bots", "use_for", "TEXT NOT NULL DEFAULT ''");
  addColumn("bots", "enabled", "INTEGER NOT NULL DEFAULT 1");
  addColumn("bots", "color", "TEXT NOT NULL DEFAULT ''");
  addColumn("bots", "icon", "TEXT NOT NULL DEFAULT ''"); // empty: iconFor its tools
  addColumn("bots", "auto_mode", "INTEGER NOT NULL DEFAULT 0");
  addColumn("bots", "native_tools", "INTEGER NOT NULL DEFAULT 0"); // on an agent CLI: may use its own tools
  addColumn("conversations", "agent_session", "TEXT"); // {engine, id}: the agent CLI session this chat carries on
  addColumn("tasks", "conversation_id", "INTEGER"); // the chat a task was made in
  addColumn("task_runs", "message_id", "INTEGER"); // where a run starts in its chat
  addColumn("conversations", "summary", "TEXT"); // running summary of messages up to summary_upto
  addColumn("conversations", "summary_upto", "INTEGER NOT NULL DEFAULT 0");
  // Full-text index over what was said and what tools found (search_chats). Kept in step by triggers;
  // filled from the messages already there the first time it's made.
  const fresh = !db.query("SELECT 1 FROM sqlite_master WHERE name = 'messages_fts'").get();
  db.run(`CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(body, tokenize = 'porter unicode61')`);
  const body = (m: string) =>
    `${m}.content || coalesce(' ' || (SELECT group_concat(substr(json_extract(value, '$.result'), 1, 1500), ' ') FROM json_each(${m}.meta, '$.calls')), '')` +
    ` || coalesce(' ' || (SELECT group_concat(substr(json_extract(value, '$.result'), 1, 1500), ' ') FROM json_each(${m}.meta, '$.delegations')), '')`;
  db.run(`CREATE TRIGGER IF NOT EXISTS messages_fts_add AFTER INSERT ON messages BEGIN INSERT INTO messages_fts (rowid, body) VALUES (NEW.id, ${body("NEW")}); END`);
  db.run(`CREATE TRIGGER IF NOT EXISTS messages_fts_drop AFTER DELETE ON messages BEGIN DELETE FROM messages_fts WHERE rowid = OLD.id; END`);
  if (fresh) db.run(`INSERT INTO messages_fts (rowid, body) SELECT id, ${body("messages")} FROM messages`);
  // The saved-facts block this chat's prompt uses, frozen until summary_upto moves (memory_upto), so the cache holds.
  addColumn("conversations", "memory", "TEXT");
  addColumn("conversations", "memory_upto", "INTEGER NOT NULL DEFAULT -1");
  // Watch tasks: a run task with a condition, the last check's outcome, and an optional end.
  addColumn("tasks", "condition", "TEXT");
  addColumn("tasks", "until_at", "INTEGER");
  addColumn("tasks", "last_result", "TEXT");
  addColumn("task_runs", "quiet", "INTEGER NOT NULL DEFAULT 0"); // a watch check that found nothing new: no notification
  addColumn("task_runs", "outcome", "TEXT"); // partly | failed: finished, but by the bot's own word the job isn't done
  addColumn("conversations", "incognito", "INTEGER NOT NULL DEFAULT 0"); // off the lists and out of search; erased when closed or left idle
  addColumn("conversations", "parent_id", "INTEGER"); // set on helper chats delegated from another chat
  db.run("CREATE INDEX IF NOT EXISTS conversations_parent ON conversations(parent_id)");
  db.run("CREATE INDEX IF NOT EXISTS task_runs_conv ON task_runs(conversation_id)");
  // Backfill parent_id once for delegated helper chats created before this column existed.
  db.run(`UPDATE conversations SET parent_id = (
    SELECT m.conversation_id FROM messages m, json_each(m.meta, '$.delegations') d
    WHERE m.meta IS NOT NULL AND json_extract(d.value, '$.conversation_id') = conversations.id
    LIMIT 1
  ) WHERE parent_id IS NULL AND id IN (
    SELECT json_extract(d.value, '$.conversation_id') FROM messages m, json_each(m.meta, '$.delegations') d
    WHERE m.meta IS NOT NULL AND json_extract(d.value, '$.delegations') IS NOT NULL AND json_extract(d.value, '$.conversation_id') IS NOT NULL
  )`);
  // The food skill was renamed swiggy (food, Instamart and Dineout in one).
  db.run(`UPDATE bots SET skills = replace(skills, '"food"', '"swiggy"') WHERE skills LIKE '%"food"%'`);
  // ponytail: databases from before keep unused "rules" and "next_note" columns; drop them if it ever matters.

  db.run(
    "INSERT OR IGNORE INTO bots (id, name, persona, tone, shape, mood, is_master) VALUES ('gork', 'Gork', ?, '#FF9F5A', 'blob', 'happy', 1)",
    [MASTER_PERSONA],
  );
  if (starters) {
    const seed = db.prepare("INSERT OR IGNORE INTO bots (id, name, persona, tone, shape, mood, character, skills) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const [id, name, persona, tone, shape, mood, skills] of STARTER_BOTS) seed.run(id, name, persona, tone, shape, mood, STARTER_BLOCKS[id] ?? "block_cube", JSON.stringify(skills));
  }

  // Bots from before skills had colours get one each, once. Starter bots get their own; the rest the next free one.
  const worn = () => (db.query("SELECT color FROM bots WHERE is_master = 0").all() as { color: string }[]).map((r) => r.color);
  const plain = (db.query("SELECT id FROM bots WHERE is_master = 0 AND color = '' ORDER BY created_at, id").all() as { id: string }[]).map((r) => r.id);
  for (const id of plain.sort((a, b) => Number(b in STARTER_COLORS) - Number(a in STARTER_COLORS)))
    db.run("UPDATE bots SET color = ? WHERE id = ?", [STARTER_COLORS[id] ?? nextColor(worn()), id]);

  // Avatars are cubes: move every bot that isn't wearing one onto one, once. Starter bots get their own; the rest take turns.
  const style = db.query("SELECT value FROM settings WHERE key = 'avatar_style'").get() as { value: string } | null;
  if (style?.value !== "cube") {
    const cubes: readonly string[] = BLOCKS;
    const rest = BLOCKS.filter((b) => b !== GORK_BLOCK && !Object.values(STARTER_BLOCKS).includes(b));
    const bots = db.query("SELECT id, character FROM bots ORDER BY created_at, id").all() as { id: string; character: string | null }[];
    let i = 0;
    for (const { id, character } of bots) {
      if (character && cubes.includes(character)) continue;
      db.run("UPDATE bots SET character = ? WHERE id = ?", [STARTER_BLOCKS[id] ?? rest[i++ % rest.length], id]);
    }
    db.run("INSERT INTO settings (key, value) VALUES ('avatar_style', 'cube') ON CONFLICT(key) DO UPDATE SET value = 'cube'");
  }
  // Gork always wears its own character; a bot already wearing it takes Gork's old one.
  db.run("UPDATE bots SET character = ? WHERE is_master = 0 AND character = ?", [OLD_GORK_BLOCK, GORK_BLOCK]);
  db.run("UPDATE bots SET character = ? WHERE is_master = 1 AND character != ?", [GORK_BLOCK, GORK_BLOCK]);

  const toBot = (r: any): Bot => {
    const skills = JSON.parse(r.skills);
    return { ...r, skills, auto_mode: !!r.auto_mode, native_tools: !!r.native_tools, enabled: !!r.enabled, icon: r.icon || iconFor(skills) };
  };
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
        "INSERT INTO bots (id, name, persona, tone, shape, mood, character, skills, autonomy, auto_mode, model, use_for, enabled, color, icon, native_tools) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [id, b.name, b.persona, b.tone, b.shape, b.mood, b.character, JSON.stringify(b.skills), b.autonomy, b.auto_mode ? 1 : 0, b.model, b.use_for ?? "", b.enabled === false ? 0 : 1, b.color ?? nextColor(worn()), b.icon ?? "", b.native_tools ? 1 : 0],
      );
      return bot(id)!;
    },
    updateBot: (id: string, b: Partial<BotInput>) => {
      for (const [k, v] of Object.entries(b)) {
        // k comes from validateBot's fixed key list, never from the request directly
        db.run(`UPDATE bots SET ${k} = ? WHERE id = ?`, [k === "skills" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? 1 : 0) : (v as any), id]);
      }
      return bot(id)!;
    },
    cards: () => db.query("SELECT id, label, brand, last4, exp FROM cards ORDER BY id").all() as Card[],
    sealedCard: (id: number) => db.query("SELECT sealed, iv FROM cards WHERE id = ?").get(id) as { sealed: Uint8Array; iv: Uint8Array } | null,
    addCard: (c: Omit<Card, "id">, sealed: Uint8Array, iv: Uint8Array) =>
      db.query("INSERT INTO cards (label, brand, last4, exp, sealed, iv) VALUES (?, ?, ?, ?, ?, ?) RETURNING id, label, brand, last4, exp").get(c.label, c.brand, c.last4, c.exp, sealed, iv) as Card,
    deleteCard: (id: number) => db.run("DELETE FROM cards WHERE id = ?", [id]).changes > 0,
    deleteBot: (id: string) => db.run("DELETE FROM bots WHERE id = ? AND is_master = 0", [id]).changes > 0,
    /** A bot's chats, the one with the latest message first: opening a bot shows that one, so it's where work is going on. */
    conversations: (botId: string) =>
      db.query("SELECT * FROM conversations c WHERE bot_id = ? AND incognito = 0 ORDER BY coalesce((SELECT max(id) FROM messages WHERE conversation_id = c.id), 0) DESC, id DESC").all(botId) as Conversation[],
    /** How a chat stands, for the apps' job lists: its last message, and the task run it belongs to (null when it was asked for). */
    chatEnd: (id: number) => {
      const last = db.query("SELECT role, substr(content, 1, 2000) AS content, json_extract(meta, '$.stopped') AS stopped, json_extract(meta, '$.shell[0].interrupted') AS interrupted FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(id) as { role: string; content: string; stopped: number | null; interrupted: number | null } | null;
      // A reminder's run points at the chat it was set in, which isn't its own.
      const run = db.query("SELECT r.status, r.outcome, r.summary, t.id AS task_id, t.title FROM task_runs r JOIN tasks t ON t.id = r.task_id WHERE r.conversation_id = ? AND t.action = 'run' ORDER BY r.id DESC LIMIT 1").get(id) as { status: string; outcome: string | null; summary: string; task_id: number; title: string } | null;
      return { last, run };
    },
    /** Every bot's chats, the ones with the latest message first, and when that was: the apps' recent chats.
     *  A chat Gork handed work to is left out: it shows as one of its parent's helpers instead (bot, chat and title).
     *  q keeps chats whose title or messages hold it; bot keeps that bot's chats and the ones it helped with. */
    recentConversations: (limit: number, filter: { q?: string; bot?: string; id?: number /* just this one, whatever it is */ } = {}) => {
      const where = filter.id ? [`c.id = ?`] : [`c.incognito = 0`, `c.parent_id IS NULL`];
      const args: (string | number)[] = filter.id ? [filter.id] : [];
      if (filter.q) {
        const like = `%${filter.q.replace(/[\\%_]/g, (x) => "\\" + x)}%`;
        const words = /^[\p{L}\p{N}\s]+$/u.test(filter.q) ? (filter.q.match(/[\p{L}\p{N}]+/gu) ?? []) : [];
        if (words.length) {
          const match = words.map((w) => `"${w}"*`).join(" AND ");
          where.push("(c.title LIKE ? ESCAPE '\\' OR c.id IN (SELECT m.conversation_id FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid WHERE messages_fts MATCH ?))");
          args.push(like, match);
        } else {
          where.push("(c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages WHERE conversation_id = c.id AND content LIKE ? ESCAPE '\\'))");
          args.push(like, like);
        }
      }
      if (filter.bot) {
        where.push(`(c.bot_id = ? OR EXISTS (SELECT 1 FROM conversations h WHERE h.parent_id = c.id AND h.bot_id = ?))`);
        args.push(filter.bot, filter.bot);
      }
      const rows = db.query(
        `SELECT c.id, c.bot_id, c.title, c.created_at,
           coalesce((SELECT created_at FROM messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1), c.created_at) AS last_at,
           (SELECT json_group_array(json_object('id', h.id, 'bot_id', h.bot_id, 'title', h.title)) FROM conversations h
              WHERE h.parent_id = c.id) AS helpers
         FROM conversations c WHERE ${where.join(" AND ")}
         ORDER BY coalesce((SELECT max(id) FROM messages WHERE conversation_id = c.id), 0) DESC, c.id DESC LIMIT ?`,
      ).all(...args, limit) as (Pick<Conversation, "id" | "bot_id" | "title" | "created_at"> & { last_at: string; helpers: string })[];
      return rows.map((r) => ({ ...r, helpers: JSON.parse(r.helpers) as { id: number; bot_id: string; title: string }[] }));
    },
    conversation: (id: number) => db.query("SELECT * FROM conversations WHERE id = ?").get(id) as Conversation | null,
    createConversation: (botId: string, title = "New chat", incognito = false, parentId: number | null = null) =>
      db.query("INSERT INTO conversations (bot_id, title, incognito, parent_id) VALUES (?, ?, ?, ?) RETURNING *").get(botId, title, incognito ? 1 : 0, parentId) as Conversation,
    /** Erases a chat and the chats it handed work to, and says which chats went and the files only they held
     *  (for the caller to delete). Null when there's no such chat, or it's an ordinary one and `ordinary` isn't set. */
    eraseChat: (id: number, ordinary = false) => {
      const found = [id, ...(db.query("SELECT json_extract(d.value, '$.conversation_id') AS c FROM messages m, json_each(m.meta, '$.delegations') d WHERE m.conversation_id = ?").all(id) as { c: number }[]).map((r) => r.c)];
      const marks = found.map(() => "?").join(",");
      const ids = (db.query(`SELECT id FROM conversations WHERE (incognito = 1 OR ?) AND id IN (${marks})`).all(ordinary, ...found) as { id: number }[]).map((r) => r.id);
      if (!ids.includes(id)) return null;
      const files = (db.query(`SELECT json_extract(f.value, '$.url') AS u FROM messages m, json_each(m.meta, '$.files') f WHERE m.conversation_id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { u: string | null }[]).flatMap((r) => (r.u ? [r.u] : []));
      db.run(`DELETE FROM conversations WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
      db.run("PRAGMA wal_checkpoint(TRUNCATE)"); // the WAL keeps old copies of the pages too
      // A file can be in other chats too (sent again, or linked in a reply): those keep it.
      const used = db.query("SELECT 1 FROM messages WHERE instr(content, ?1) OR instr(coalesce(meta, ''), ?1) LIMIT 1");
      return { ids, files: files.filter((u) => !used.get(u)) };
    },
    /** Incognito chats with nothing said for `ms`: the app was closed without erasing them. */
    idleIncognito: (ms: number) =>
      (db.query("SELECT c.id FROM conversations c WHERE c.incognito = 1 AND max(unixepoch(c.created_at), coalesce((SELECT unixepoch(max(created_at)) FROM messages WHERE conversation_id = c.id), 0)) < ?").all(Math.floor((Date.now() - ms) / 1000)) as { id: number }[]).map((r) => r.id),
    setContext: (messageId: number, context: string) =>
      db.run("UPDATE messages SET meta = json_set(coalesce(meta, '{}'), '$.context', ?) WHERE id = ?", [context, messageId]),
    savedApprovals: () => (db.query("SELECT data FROM approvals ORDER BY rowid").all() as { data: string }[]).map((r) => JSON.parse(r.data) as unknown),
    saveApproval: (id: string, a: object) => db.run("INSERT OR REPLACE INTO approvals (id, data) VALUES (?, ?)", [id, JSON.stringify(a)]),
    dropApproval: (id: string) => db.run("DELETE FROM approvals WHERE id = ?", [id]),
    /** The chat the user sees: the one that (through others) handed work to this one, or itself. */
    chatRoot: (id: number): number => {
      const r = db.query("WITH RECURSIVE up(id, parent_id) AS (SELECT id, parent_id FROM conversations WHERE id = ? UNION SELECT c.id, c.parent_id FROM conversations c JOIN up ON c.id = up.parent_id) SELECT id FROM up WHERE parent_id IS NULL OR parent_id NOT IN (SELECT id FROM conversations)").get(id) as { id: number } | null;
      return r?.id ?? id;
    },
    /** A chat and every chat it handed work to. */
    chatFamily: (id: number): number[] =>
      (db.query("WITH RECURSIVE down(id) AS (SELECT id FROM conversations WHERE id = ? UNION SELECT c.id FROM conversations c JOIN down ON c.parent_id = down.id) SELECT id FROM down").all(id) as { id: number }[]).map((r) => r.id),
    frozenMemory: (id: number, build: () => string) => {
      const c = db.query("SELECT memory, memory_upto, summary_upto FROM conversations WHERE id = ?").get(id) as { memory: string | null; memory_upto: number; summary_upto: number } | null;
      if (!c) return build();
      // Changing it starts the CLI's session over, so it only follows new facts once the chat has rested for an hour.
      const before = db.query("SELECT unixepoch(created_at) AS at FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1 OFFSET 1").get(id) as { at: number } | null;
      const rested = !!before && Date.now() / 1000 - before.at > 3600;
      if (c.memory !== null && c.memory_upto === c.summary_upto && !rested) return c.memory;
      const m = build();
      db.run("UPDATE conversations SET memory = ?, memory_upto = ? WHERE id = ?", [m, c.summary_upto, id]);
      return m;
    },
    /** The agent CLI session a chat carries on with: {engine, id}, or null. */
    agentSession: (id: number): { engine: string; id: string } | null => {
      const r = db.query("SELECT agent_session FROM conversations WHERE id = ?").get(id) as { agent_session: string | null } | null;
      try {
        return r?.agent_session ? JSON.parse(r.agent_session) : null;
      } catch {
        return null;
      }
    },
    setAgentSession: (id: number, s: { engine: string; id: string } | null) => db.run("UPDATE conversations SET agent_session = ? WHERE id = ?", [s ? JSON.stringify(s) : null, id]),
    setSummary: (id: number, summary: string, upto: number) =>
      db.run("UPDATE conversations SET summary = ?, summary_upto = ? WHERE id = ?", [summary, upto, id]),
    setTitle: (id: number, title: string) => db.run("UPDATE conversations SET title = ? WHERE id = ?", [title, id]),
    /** A chat's messages, oldest first; with `after`, only those after that message id (the ones a summary doesn't cover). */
    messages: (conversationId: number, after = 0) =>
      (db.query("SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id").all(conversationId, after) as any[]).map(toMessage),
    /** The `limit` messages before message id `before` (or the latest), oldest first: a page for the apps to scroll back through. */
    messagePage: (conversationId: number, limit: number, before?: number) =>
      (db.query("SELECT * FROM messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(conversationId, before ?? Number.MAX_SAFE_INTEGER, limit) as any[]).reverse().map(toMessage),
    addMessage: (conversationId: number, role: Message["role"], content: string, meta?: MessageMeta) => {
      // Only non-empty lists and strings (and true flags) are stored.
      const kept = Object.fromEntries(Object.entries(meta ?? {}).filter(([, v]) => v === true || (Array.isArray(v) && v.length) || (typeof v === "string" && v)));
      if (meta?.delegations?.length) {
        for (const d of meta.delegations) {
          if (d.conversation_id) db.run("UPDATE conversations SET parent_id = ? WHERE id = ? AND parent_id IS NULL", [conversationId, d.conversation_id]);
        }
      }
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
