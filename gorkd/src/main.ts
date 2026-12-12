import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { runTurn } from "./agent";
import { openDb, validateBot, type BotInput, type Db } from "./db";
import { streamChat, type ChatFn, type ModelConfig } from "./llm";

const DEFAULTS = { baseUrl: "https://opencode.ai/inference/openai/v1", model: "glm-5.3" };
const SECRET = { service: "gork", name: "model-api-key" };

async function getApiKey(): Promise<string | null> {
  if (process.env.GORK_API_KEY) return process.env.GORK_API_KEY;
  try {
    return await Bun.secrets.get(SECRET);
  } catch {
    return null; // no OS keychain available (e.g. headless Linux): use GORK_API_KEY
  }
}

async function modelConfig(db: Db, botModel: string | null): Promise<ModelConfig> {
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error("No API key set. Add one in Settings.");
  return {
    baseUrl: db.getSetting("baseUrl") ?? DEFAULTS.baseUrl,
    model: botModel ?? db.getSetting("model") ?? DEFAULTS.model,
    apiKey,
  };
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const bad = (error: string, status = 400) => json({ error }, status);

export function createServer(db: Db, opts: { hostname: string; port: number; chat?: ChatFn }) {
  const chat = opts.chat ?? streamChat;

  return Bun.serve({
    hostname: opts.hostname,
    port: opts.port,
    idleTimeout: 0, // streams can be long
    routes: {
      "/api/health": () => json({ ok: true }),

      "/api/bots": {
        GET: () => json(db.bots()),
        POST: async (req) => {
          const v = validateBot(await req.json().catch(() => null), false);
          if (typeof v === "string") return bad(v);
          const defaults = { tone: "#FFD166", shape: "circle", mood: "happy", character: "none", skills: [], autonomy: "auto", model: null };
          return json(db.createBot({ ...defaults, ...v } as BotInput), 201);
        },
      },

      "/api/bots/:id": {
        GET: (req) => {
          const bot = db.bot(req.params.id);
          return bot ? json(bot) : bad("Unknown bot", 404);
        },
        PUT: async (req) => {
          if (!db.bot(req.params.id)) return bad("Unknown bot", 404);
          const v = validateBot(await req.json().catch(() => null), true);
          if (typeof v === "string") return bad(v);
          return json(db.updateBot(req.params.id, v));
        },
        DELETE: (req) => {
          const bot = db.bot(req.params.id);
          if (!bot) return bad("Unknown bot", 404);
          if (bot.is_master) return bad("Gork can't be deleted");
          db.deleteBot(bot.id);
          return json({ ok: true });
        },
      },

      "/api/bots/:id/conversations": {
        GET: (req) => (db.bot(req.params.id) ? json(db.conversations(req.params.id)) : bad("Unknown bot", 404)),
        POST: (req) => (db.bot(req.params.id) ? json(db.createConversation(req.params.id), 201) : bad("Unknown bot", 404)),
      },

      "/api/conversations/:id/messages": {
        GET: (req) => {
          const id = Number(req.params.id);
          return db.conversation(id) ? json(db.messages(id)) : bad("Unknown conversation", 404);
        },
        POST: async (req) => {
          const id = Number(req.params.id);
          const convo = db.conversation(id);
          if (!convo) return bad("Unknown conversation", 404);
          const body = (await req.json().catch(() => null)) as { content?: unknown } | null;
          const content = typeof body?.content === "string" ? body.content.trim() : "";
          if (!content) return bad("content is required");
          if (content.length > 20_000) return bad("content is too long");

          if (!(await getApiKey())) return bad("No API key set. Add one in Settings.", 412);
          const bot = db.bot(convo.bot_id)!;
          const userMsg = db.addMessage(id, "user", content);
          if (db.messages(id).length === 1) db.setTitle(id, content.slice(0, 60));

          const enc = new TextEncoder();
          // The turn is not tied to the request: if the app disconnects, the bot keeps going and saves its reply.
          let open = true;
          let ctrl!: ReadableStreamDefaultController<Uint8Array>;
          const write = (s: string) => {
            if (!open) return;
            try {
              ctrl.enqueue(enc.encode(s));
            } catch {
              open = false; // client went away
            }
          };
          const send = (obj: object) => write(`data: ${JSON.stringify(obj)}\n\n`);
          const heartbeat = setInterval(() => write(": ping\n\n"), 15_000); // keeps quiet stretches (long tools) alive
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              ctrl = c;
            },
            cancel() {
              open = false;
            },
          });
          send({ user: userMsg });
          runTurn({ db, chat, cfgFor: (b) => modelConfig(db, b.model), bot, conversationId: id, send })
            .catch((e) => send({ error: (e as Error).message }))
            .finally(() => {
              clearInterval(heartbeat);
              if (open) {
                open = false;
                try {
                  ctrl.close();
                } catch {}
              }
            });
          return new Response(stream, {
            headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
          });
        },
      },

      "/api/settings": {
        GET: async () =>
          json({
            baseUrl: db.getSetting("baseUrl") ?? DEFAULTS.baseUrl,
            model: db.getSetting("model") ?? DEFAULTS.model,
            hasApiKey: !!(await getApiKey()),
          }),
        PUT: async (req) => {
          const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body) return bad("JSON body required");
          for (const key of ["baseUrl", "model"] as const) {
            const v = body[key];
            if (v === undefined) continue;
            if (typeof v !== "string" || !v.trim()) return bad(`${key} must be a non-empty string`);
            if (key === "baseUrl" && !/^https?:\/\//.test(v)) return bad("baseUrl must start with http:// or https://");
            db.setSetting(key, v.trim());
          }
          if (typeof body.apiKey === "string" && body.apiKey.trim()) {
            try {
              await Bun.secrets.set({ ...SECRET, value: body.apiKey.trim() });
            } catch {
              return bad("No OS keychain on this machine. Set GORK_API_KEY in gorkd's environment instead.", 500);
            }
          }
          return json({ ok: true });
        },
      },
    },
    fetch: () => bad("Not found", 404),
  });
}

if (import.meta.main) {
  const dataDir = process.env.GORK_DATA ?? join(homedir(), ".gork");
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, "gork.db"));
  // ponytail: localhost by default; binding to the tailnet IP + `tailscale whois` auth comes with Machines (M7).
  const server = createServer(db, {
    hostname: process.env.GORK_HOST ?? "127.0.0.1",
    port: Number(process.env.GORK_PORT ?? 7777),
  });
  console.log(`gorkd listening on ${server.url}`);
}
