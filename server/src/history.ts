import type { Db } from "./db";
import type { Tool, ToolCall } from "./types";

// ---- search_chats: full-text search over past chats and what their tools found (messages_fts, see db.ts) ----

export const searchChatsTool: Tool = {
  type: "function",
  function: {
    name: "search_chats",
    description: "Search past chats with any bot, including what their tools found. Returns snippets with the bot, date and a link.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for, like \"passport renewal\"" },
        bot: { type: "string", description: "Only chats with this bot (its id)" },
        days: { type: "number", description: "Only the last this many days" },
      },
      required: ["query"],
    },
  },
};

type Hit = { message_id: number; conversation_id: number; title: string; bot_id: string; bot_name: string | null; role: string; created_at: string; snip: string };

export function searchChats(db: Db, query: string, opts: { bot?: string; days?: number; limit?: number } = {}): Hit[] {
  // Each word is quoted, so the user's punctuation can't break FTS syntax; any word matches, the best matches first.
  const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length) return [];
  const match = words.map((w) => `"${w}"`).join(" OR ");
  const since = opts.days && opts.days > 0 ? new Date(Date.now() - opts.days * 86_400_000).toISOString().replace("T", " ").slice(0, 19) : "0";
  return db.raw
    .query(
      `SELECT m.id AS message_id, c.id AS conversation_id, c.title, c.bot_id, b.name AS bot_name, m.role, m.created_at,
              snippet(messages_fts, 0, '**', '**', '…', 24) AS snip
       FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid JOIN conversations c ON c.id = m.conversation_id LEFT JOIN bots b ON b.id = c.bot_id
       WHERE messages_fts MATCH ? AND c.incognito = 0 AND (? IS NULL OR c.bot_id = ?) AND m.created_at >= ?
       ORDER BY bm25(messages_fts), m.id DESC LIMIT ?`,
    )
    .all(match, opts.bot ?? null, opts.bot ?? null, since, opts.limit ?? 8) as Hit[];
}

export function runSearchChats(db: Db, call: ToolCall): string {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  const query = String(a.query ?? "").trim();
  if (!query) return "Error: query is required";
  const hits = searchChats(db, query, { bot: a.bot ? String(a.bot) : undefined, days: Number(a.days) || undefined });
  if (!hits.length) return `No past chat mentions “${query}”${a.bot ? ` with ${a.bot}` : ""}. Try other words or a wider time.`;
  return [
    `Matches, best first (link the user to a chat with its link):`,
    ...hits.map((h, i) => `${i + 1}. ${h.created_at.slice(0, 10)} · ${h.bot_name ?? h.bot_id} · “${h.title}” · ${h.role === "user" ? "the user said" : "the bot found"}: ${h.snip.replace(/\s+/g, " ")}\n   Link: gork://chat/${h.bot_id}?conversation=${h.conversation_id}`),
  ].join("\n");
}
