import { mkdirSync, rmSync } from "node:fs";
import { BUILD, VERSION } from "./version";
import { handle, seal, validateCard } from "./payments";
import { homedir, hostname } from "node:os";
import { basename, join } from "node:path";
import { endProgress, jobOf, noteProgress } from "./jobs";
import { runTurn } from "./agent";
import { startTrace } from "./trace";
import { AUTONOMY, GORK_BLOCK, iconFor, ICONS, openDb, SKILLS, validateBot, type BotInput, type Conversation, type Db } from "./db";
import { checkModel, listModels, modelFor, provider, PROVIDERS } from "./providers";
import { agentModels, chatKey, engine, engineFor, engineProblem, engineStatus, eraseSession, setupEngines, shutdownEngines } from "./agents/registry";
import { check, clisHealth } from "./agents/health";
import { install, installing, INSTALLERS } from "./agents/install";
import { complete } from "./agents/turn";
import type { Engine } from "./agents/types";
import { handleMcp, setMcpBase } from "./agents/mcpserve";
import { disconnectSwiggy, finishSwiggySignIn, startSwiggySignIn, swiggyTools } from "./swiggy";
import { hasDrive } from "./drive";
import { driveStorage } from "./gdrive";
import { finishGoogleSignIn, googleAccounts, googleClient, removeGoogleAccount, setGoogleClient, startGoogleSignIn } from "./google";
import { addMailAccount, MAIL_PROVIDERS, mailAccounts, removeMailAccount, warmMail } from "./mail";
import { browserConfig, browserFresh, browserInput, browserShot, browserTabs, closeBrowser, closeTabs } from "./browser";
import { approvals, running } from "./shell";
import { forgetSuggestions, learnSuggestions, suggestions } from "./suggest";
import { addMemory, memories, removeMemory, SECRET as isSecret, updateMemory, webHttp, webSecrets } from "./web";
import { checkSchedule, createScheduler, events, liveSnapshot, taskStore, type GorkEvent } from "./tasks";
import { allowed, tailnet } from "./remote";
import { proxied, refusal } from "./gate";
import { goLive, watchLive } from "./live";
import { webUi } from "./webui";
import { secrets } from "./secrets";
import { fileAt, filesDir, phone, saveUpload } from "./phone";
import { namedPeople, photoImage } from "./photos";
import { integrations, setImmich } from "./integrations";

const SECRET = "model-api-key";

// OpenCode Go's key. Read from the keychain once, then kept in memory: a keychain read costs ~0.1-0.5 s.
let apiKey: Promise<string | null> | undefined;
function getApiKey(): Promise<string | null> {
  if (process.env.GORK_API_KEY) return Promise.resolve(process.env.GORK_API_KEY);
  return (apiKey ??= secrets.get(SECRET).catch(() => null)); // no OS keychain (e.g. headless Linux): use GORK_API_KEY
}

const DESCRIBE_PROMPT = `You write the instructions for a personal assistant bot, from its name. Write 3 to 5 short sentences, in the second person, starting "You are <name>." Say what it does for the user, how it should work (what to check, what to ask, what to do on its own), and how it should answer (tone, length, format). Be concrete to what the name suggests; don't invent tools or accounts. Plain text only: no heading, list, or quotes.`;

const TASK_PROMPT = `You write what a personal assistant bot is told each time a scheduled task runs, from the task's title and its current text (which may be rough or empty). Write 2 to 5 short sentences in the second person: what to check or do, and what to report back. Keep every concrete detail from the current text (names, numbers, places, links, accounts). Don't invent tools or accounts. Plain text only: no heading, list, or quotes.`;

const REMINDER_PROMPT = `You write the text of a reminder sent to the user, from its title and its current text (which may be rough or empty). One short, friendly sentence. Keep every concrete detail (names, times, places). Plain text only: no quotes.`;

const DRAFT_PROMPT = `You design a skill for a personal assistant from the user's one-line idea. Answer with one JSON object and nothing else:
{"name": short friendly name, 1 to 3 words, "persona": 3 to 5 short sentences in the second person starting "You are <name>.", saying what it does, how it works (what to check, what to ask, what to do on its own) and how it answers, "use_for": what it's for in 3 to 6 plain words ("Flights, stays and trip prices"), "icon": the closest of ${JSON.stringify(ICONS)}, "skills": the ones it needs from ${JSON.stringify(SKILLS)}, "autonomy": "ask" (checks before every action), "balanced" (asks before anything big) or "auto" (just does it, asks before paying)}.
Pick only skills the idea needs (files is the home file server, google is Google Drive, Docs and Sheets). Don't invent tools or accounts.`;

const REVISE_PROMPT = `You edit one skill of a personal assistant the way its user asks. You get the skill as JSON and the change they want. Answer with one JSON object and nothing else:
{"persona": the whole instructions with the change worked in, "use_for": what it's for in 3 to 6 plain words, "skills": the ones it needs from ${JSON.stringify(SKILLS)}, "autonomy": "ask" (checks before every action), "balanced" (asks before anything big) or "auto" (just does it, asks before paying), "said": one short sentence to the user saying what you changed}.
Change only what they ask for: every other instruction stays word for word, and so do the fields the change doesn't touch. Don't invent tools or accounts. If it can't be done by editing the skill, change nothing and say why in "said".`;

/** The first JSON object in a model's answer (it may wrap it in a code fence or a sentence), or null. */
export function firstJson(text: string): Record<string, unknown> | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const v = JSON.parse(text.slice(a, b + 1)); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const bad = (error: string, status = 400) => json({ error }, status);

// Shared by every listener (local and tailnet), so Stop works whichever one started the reply.
let remote: { url: string; owner: string } | null = null; // set when the server also listens on the tailnet

type Guard = (ip: string | undefined) => Promise<boolean>;
/** Wraps every route handler: callers the guard or gate.ts rejects get a 403. */
function guardRoutes<T extends Record<string, any>>(guard: Guard | undefined, routes: T): T {
  const wrap = (h: (req: Request, server: any) => unknown) => async (req: Request, server: any) => {
    if (guard && !(await guard(server.requestIP(req)?.address))) return bad("Only your own devices can use this Gork.", 403);
    const no = await refusal(req);
    return no ? bad(no, 403) : h(req, server);
  };
  const out: Record<string, any> = {};
  for (const [path, r] of Object.entries(routes))
    out[path] = typeof r === "function" ? wrap(r) : Object.fromEntries(Object.entries(r).map(([m, h]) => [m, wrap(h as any)]));
  return out as T;
}

/** The state and code in a sign-in address the user pasted, or what's wrong with it. */
async function pastedReturn(req: Request): Promise<{ state: string; code: string } | string> {
  const url = ((await req.json().catch(() => null)) as { url?: unknown } | null)?.url;
  try {
    const q = new URL(String(url).trim()).searchParams;
    if (q.get("error")) return q.get("error") === "access_denied" ? "You cancelled the sign-in." : q.get("error")!;
    if (q.get("state") && q.get("code")) return { state: q.get("state")!, code: q.get("code")! };
  } catch {}
  return "That isn't the address the sign-in ended on. Copy the whole address from the browser's address bar: it starts with http://127.0.0.1 or http://localhost.";
}

const factProblem = (text: string) => (!text || text.length > 500 ? "text must be 1–500 characters" : isSecret(text) ? "Gork doesn't keep card numbers, passwords or PINs as memories." : null);

/** Erases a chat and everything it left: replies still going, its hand-offs, attached and fetched files, and its
 *  browser tabs. False when there's no such chat; an ordinary one only goes with `ordinary`. */
export function eraseChat(db: Db, id: number, ordinary = false) {
  const sessions = new Map(db.chatFamily(id).map((c) => [c, db.agentSession(c)])); // read before their rows go
  const gone = db.eraseChat(id, ordinary);
  if (!gone) return false;
  if (ordinary) forgetSuggestions(db);
  for (const url of gone.files) {
    const f = fileAt(url);
    if (f) for (const path of [f.path, f.path + ".gork.txt", f.path + ".gork.jpg"]) rmSync(path, { force: true });
  }
  for (const c of gone.ids) { running.get(c)?.abort(); void closeTabs(c); void eraseSession(chatKey(c), sessions.get(c)); }
  return true;
}

export function createServer(db: Db, opts: { hostname: string; port: number; engine?: Engine /* runs every model (tests) */; scheduler?: boolean; guard?: Guard }) {
  setupEngines({ apiKey: getApiKey });
  if (!opts.guard) approvals.restore(db); // what was waiting for the user when the server stopped
  const own = opts.engine;
  /** One question to the default model: drafts for the editors. Throws with a reason for the user. */
  const write = async (system: string, prompt: string, signal: AbortSignal) => {
    const chosen = modelFor(db);
    const { engine: e, id } = own ? { engine: own, id: chosen } : engineFor(chosen);
    const no = own ? null : await engineProblem(e);
    if (no) throw new Error(no);
    return complete(e, id, system, prompt, AbortSignal.any([signal, AbortSignal.timeout(120_000)]));
  };
  const tasks = taskStore(db);
  const scheduler = createScheduler(db, async (bot, conversationId) => {
    // Registered like a chat reply, so the chat's Stop button stops it; its progress goes out as events for the apps.
    const stop = new AbortController();
    running.set(conversationId, stop);
    const live = goLive(conversationId);
    const send = (e: any) => {
      noteProgress(conversationId, e);
      live.send(e);
      if (e.delta !== undefined || e.rewind !== undefined || e.step) events.emit({ type: "task_progress", conversation_id: conversationId, delta: e.delta, rewind: e.rewind, step: e.step });
    };
    try {
      const r = await runTurn({ db, engine: own, bot, conversationId, send, signal: stop.signal, scheduled: true });
      return { text: r.message?.content ?? "", error: r.error, stopped: stop.signal.aborted, final: r.over };
    } finally {
      live.end();
      if (running.get(conversationId) === stop) { running.delete(conversationId); endProgress(conversationId); }
    }
  });
  if (opts.scheduler !== false) scheduler.start();
  /** Saves the user's message and starts the reply. Returns its events as a stream; the reply goes on without a reader. */
  async function reply(convo: Conversation, content: string, files: unknown[], fresh = false): Promise<Response> {
    const t0 = performance.now();
    const id = convo.id;
    const bot = db.bot(convo.bot_id)!;
    if (!bot.enabled) return bad(`The ${bot.name} skill is turned off. Turn it on in Skills to keep using this chat.`, 409);
    const no = own ? null : await engineProblem(engineFor(modelFor(db, bot, !!convo.incognito)).engine);
    if (no) return bad(no, 412);
    const refs = files.map((f: any) => ({ name: String(f.name).slice(0, 200), url: f.url, size: fileAt(f.url)!.size }));
    approvals.dropRevived(id); // moving on: a question from before a restart isn't waited for any more
    // The quick bar's first ask: the model's context starts here. Earlier messages stay in the chat, out of the prompt;
    // saved facts about the user still go with it.
    if (fresh) {
      running.get(id)?.abort();
      const last = db.messagePage(id, 1)[0];
      if (last) db.setSummary(id, "", last.id);
      const session = db.agentSession(id);
      db.setAgentSession(id, null);
      await eraseSession(chatKey(id), session);
    }
    const userMsg = db.addMessage(id, "user", content, { files: refs });
    if (convo.title === "New chat" && db.messagePage(id, 2).length === 1) {
      const first = (content || refs.map((f) => f.name).join(", ")).split("\n")[0].trim();
      db.setTitle(id, first.length <= 60 ? first : `${first.slice(0, 59).replace(/\s+\S*$/, "")}…`);
    }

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
    const trace = startTrace({ conversation: id, bot: convo.bot_id }, t0);
    trace.mark("accepted"); // key checked, user message saved
    let shown = false; // first thing the user sees: text, a step or a hand-off card
    const live = goLive(id);
    const send = (obj: any) => {
      noteProgress(id, obj);
      live.send(obj);
      if (!shown && (obj.delta || obj.step || obj.delegate)) (shown = true), trace.mark("first_visible", { kind: obj.delta ? "delta" : obj.step ? "step" : "delegate" });
      write(`data: ${JSON.stringify(obj)}\n\n`);
    };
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
    running.get(id)?.abort(); // a new message replaces a reply still running
    const stop = new AbortController();
    running.set(id, stop);
    endProgress(id); // what the reply it replaces was doing
    // The other apps' job lists move it to Working now, and out of it when it ends.
    const changed = () => { if (!convo.incognito) events.emit({ type: "chats_changed" }); };
    changed();
    runTurn({ db, engine: own, bot, conversationId: id, send, signal: stop.signal, trace })
      .catch((e) => send({ error: (e as Error).message }))
      .finally(() => {
        trace.end();
        live.end();
        if (running.get(id) === stop) { running.delete(id); endProgress(id); }
        changed();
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
  }
  const taskOr404 = (id: string) => tasks.task(Number(id));

  // Agent CLIs reach Gork's tools on the local listener: loopback, or the address it was told to listen on.
  const local = /^(0\.0\.0\.0|::|localhost|)$/.test(opts.hostname) ? "127.0.0.1" : opts.hostname;
  const server = Bun.serve({
    hostname: opts.hostname,
    port: opts.port,
    idleTimeout: 0, // streams can be long
    routes: {
      // Gork's tools for agent CLIs on this machine (MCP over HTTP). Only on the local listener, only from this machine, and never through a proxy.
      "/mcp/:token": (req: any, srv: any): Response | Promise<Response> => opts.guard || proxied(req) ? new Response("Forbidden", { status: 403 }) : handleMcp(req, req.params.token, srv.requestIP(req)?.address, local),
      ...guardRoutes(opts.guard, {
      "/api/health": () => json({ ok: true, version: VERSION, build: BUILD }),

      "/api/bots": {
        GET: () => json(db.bots()),
        POST: async (req) => {
          const v = validateBot(await req.json().catch(() => null), false);
          if (typeof v === "string") return bad(v);
          if (v.character === GORK_BLOCK || v.character === "aura_gork") return bad("That avatar is Gork's own");
          const modelErr = v.model ? await checkModel(db, v.model) : null;
          if (modelErr) return bad(modelErr);
          const defaults = { tone: "#FFD166", shape: "circle", mood: "happy", character: "block_cube", skills: [], autonomy: "auto", auto_mode: false, model: null };
          const bot = db.createBot({ ...defaults, ...v } as BotInput);
          events.emit({ type: "bots_changed" }); // other open apps refresh their sidebars
          return json(bot, 201);
        },
      },

      // The editor's wand: a description for a bot, written from its name (and skills, if picked). Not saved here.
      "/api/bots/describe": {
        POST: async (req) => {
          const b = (await req.json().catch(() => null)) as { name?: unknown; skills?: unknown } | null;
          const name = typeof b?.name === "string" ? b.name.trim().slice(0, 80) : "";
          if (!name) return bad("Give the skill a name first");
          const skills = Array.isArray(b?.skills) ? b.skills.filter((x): x is string => typeof x === "string").slice(0, 10) : [];
          let persona = "";
          try {
            persona = await write(DESCRIBE_PROMPT, `Name: ${name}` + (skills.length ? `\nIt can use: ${skills.join(", ")}` : ""), req.signal);
          } catch (e) {
            return bad((e as Error).message, 502);
          }
          persona = persona.trim();
          return persona ? json({ persona }) : bad("The model sent nothing back; try again", 502);
        },
      },

      // New bot from one line ("plans my weekend trips"): a name, description, skills and independence to review. Not saved here.
      "/api/bots/draft": {
        POST: async (req) => {
          const b = (await req.json().catch(() => null)) as { idea?: unknown } | null;
          const idea = typeof b?.idea === "string" ? b.idea.trim().slice(0, 500) : "";
          if (!idea) return bad("Say what the skill should do");
          let text = "";
          try {
            text = await write(DRAFT_PROMPT, idea, req.signal);
          } catch (e) {
            return bad((e as Error).message, 502);
          }
          const d = firstJson(text);
          const name = typeof d?.name === "string" ? d.name.trim().slice(0, 40) : "";
          const persona = typeof d?.persona === "string" ? d.persona.trim().slice(0, 4000) : "";
          if (!name || !persona) return bad("The model's draft didn't come through; try again", 502);
          const skills = Array.isArray(d!.skills) ? [...new Set(d!.skills.filter((x): x is (typeof SKILLS)[number] => (SKILLS as readonly unknown[]).includes(x)))] : [];
          const autonomy = (AUTONOMY as readonly unknown[]).includes(d!.autonomy) ? d!.autonomy : "balanced";
          const use_for = typeof d!.use_for === "string" ? d!.use_for.trim().slice(0, 120) : "";
          const icon = (ICONS as readonly unknown[]).includes(d!.icon) ? d!.icon : iconFor(skills);
          return json({ name, persona, use_for, icon, skills, autonomy });
        },
      },

      // "Change it by talking": the skill as it's being edited, with a change in plain words worked in. Not saved here.
      "/api/bots/:id/revise": {
        POST: async (req) => {
          const bot = db.bot(req.params.id);
          if (!bot) return bad("Unknown bot", 404);
          const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
          const ask = typeof b?.ask === "string" ? b.ask.trim().slice(0, 1000) : "";
          if (!ask) return bad("Say what to change");
          const text = (k: string, max: number) => (typeof b![k] === "string" ? (b![k] as string).trim().slice(0, max) : undefined);
          const known = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is (typeof SKILLS)[number] => (SKILLS as readonly unknown[]).includes(x)))] : undefined);
          const now = { name: text("name", 80) || bot.name, persona: text("persona", 4000) || bot.persona, use_for: text("use_for", 120) ?? bot.use_for, skills: known(b!.skills) ?? bot.skills, autonomy: (AUTONOMY as readonly unknown[]).includes(b!.autonomy) ? (b!.autonomy as string) : bot.autonomy };
          let out = "";
          try {
            out = await write(REVISE_PROMPT, `Skill:\n${JSON.stringify(now)}\n\nChange: ${ask}`, req.signal);
          } catch (e) {
            return bad((e as Error).message, 502);
          }
          const d = firstJson(out);
          const str = (k: string, max: number) => (typeof d?.[k] === "string" ? (d[k] as string).trim().slice(0, max) : "");
          if (!str("persona", 4000)) return bad("The change didn't come through; try again", 502);
          const skills = bot.is_master ? now.skills : known(d!.skills) ?? now.skills; // Gork has every tool
          return json({
            persona: str("persona", 4000), use_for: str("use_for", 120) || now.use_for, skills: skills.filter((s) => s !== "payments" || skills.includes("browser")),
            autonomy: (AUTONOMY as readonly unknown[]).includes(d!.autonomy) ? d!.autonomy : now.autonomy, said: str("said", 300) || "Changed.",
          });
        },
      },

      "/api/bots/:id": {
        GET: (req) => {
          const bot = db.bot(req.params.id);
          return bot ? json(bot) : bad("Unknown bot", 404);
        },
        PUT: async (req) => {
          const current = db.bot(req.params.id);
          if (!current) return bad("Unknown bot", 404);
          const body = await req.json().catch(() => null);
          if (current.is_master && body && typeof body === "object") { delete body.character; delete body.tone; delete body.enabled; } // Gork keeps its own avatar, and the editor sends it back with every save
          const v = validateBot(body, true);
          if (typeof v === "string") return bad(v);
          if (!current.is_master && (v.character === GORK_BLOCK || v.character === "aura_gork")) return bad("That avatar is Gork's own");
          const modelErr = v.model ? await checkModel(db, v.model) : null;
          if (modelErr) return bad(modelErr);
          const bot = db.updateBot(req.params.id, v);
          if (v.auto_mode === true) approvals.autoApprove(bot.id);
          events.emit({ type: "bots_changed" });
          return json(bot);
        },
        DELETE: (req) => {
          const bot = db.bot(req.params.id);
          if (!bot) return bad("Unknown bot", 404);
          if (bot.is_master) return bad("Gork can't be deleted");
          db.deleteBot(bot.id);
          forgetSuggestions(db); // its chats went with it
          events.emit({ type: "bots_changed" });
          return json({ ok: true });
        },
      },

      "/api/bots/:id/conversations": {
        GET: (req) => (db.bot(req.params.id) ? json(db.conversations(req.params.id)) : bad("Unknown bot", 404)),
        POST: async (req) => {
          if (!db.bot(req.params.id)) return bad("Unknown bot", 404);
          const body = (await req.json().catch(() => null)) as { title?: unknown; incognito?: unknown } | null;
          const title = typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 60) : undefined;
          return json(db.createConversation(req.params.id, title, body?.incognito === true), 201);
        },
      },

      "/api/conversations": {
        GET: (req) => {
          const p = new URL(req.url).searchParams;
          const list = db.recentConversations(Math.min(Math.max(Number(p.get("limit")) || 20, 1), 1000), { q: p.get("q")?.trim() || undefined, bot: p.get("bot") || undefined });
          return json(list.map((c) => ({ ...c, ...jobOf(db, c) })));
        },
      },

      "/api/conversations/:id/messages": {
        GET: (req) => {
          const id = Number(req.params.id);
          if (!db.conversation(id)) return bad("Unknown conversation", 404);
          // ?limit=40 gives the latest page; &before=<message id> the page before it. No limit: the whole chat.
          const q = new URL(req.url).searchParams;
          const limit = Math.min(200, Number(q.get("limit")) || 0);
          return json(limit ? db.messagePage(id, limit, Number(q.get("before")) || undefined) : db.messages(id));
        },
        POST: async (req) => {
          const id = Number(req.params.id);
          const convo = db.conversation(id);
          if (!convo) return bad("Unknown conversation", 404);
          const body = (await req.json().catch(() => null)) as { content?: unknown; attachments?: unknown; fresh?: unknown } | null;
          const content = typeof body?.content === "string" ? body.content.trim() : "";
          const files = Array.isArray(body?.attachments) ? (body.attachments as unknown[]).slice(0, 10) : [];
          if (!files.every((f: any) => f && typeof f.url === "string" && typeof f.name === "string" && fileAt(f.url))) return bad("An attached file is missing; attach it again");
          if (!content && !files.length) return bad("content is required");
          if (content.length > 20_000) return bad("content is too long");
          return reply(convo, content, files, body?.fresh === true);
        },
      },

      "/api/conversations/:id": {
        // One chat as the list shows it; also a helper's or an incognito one.
        GET: (req) => {
          const id = Number(req.params.id), c = id ? db.recentConversations(1, { id })[0] : undefined;
          return c ? json({ ...c, ...jobOf(db, c), incognito: !!db.conversation(id)!.incognito }) : bad("Unknown conversation", 404);
        },
        PATCH: async (req) => {
          const id = Number(req.params.id);
          if (!db.conversation(id)) return bad("Unknown conversation", 404);
          const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
          const title = typeof body?.title === "string" ? body.title.trim().slice(0, 60) : "";
          if (!title) return bad("A chat needs a name");
          db.setTitle(id, title);
          events.emit({ type: "chats_changed" });
          return json({ ok: true });
        },
        // Closing an incognito chat erases it, with its files and browser tabs. An ordinary chat needs ?ordinary=1,
        // so a mistaken incognito clean-up can't delete one.
        DELETE: (req) => {
          const id = Number(req.params.id), ordinary = new URL(req.url).searchParams.get("ordinary") === "1";
          if (!eraseChat(db, id, ordinary)) return bad(ordinary ? "Unknown conversation" : "No incognito chat with that id", 404);
          if (ordinary) events.emit({ type: "chats_changed" });
          return json({ ok: true });
        },
      },

      "/api/conversations/:id/live": {
        // The reply in progress as its stream sends it, from its start. 404 when nothing is running.
        GET: (req) => {
          const enc = new TextEncoder();
          let off: (() => void) | null = null;
          let ping: ReturnType<typeof setInterval>;
          const end = () => (clearInterval(ping), off?.());
          let first: Uint8Array[] | null = [];
          let ctrl: ReadableStreamDefaultController<Uint8Array> | undefined;
          const put = (s: string) => {
            if (first && !ctrl) return void first.push(enc.encode(s));
            try { ctrl!.enqueue(enc.encode(s)); } catch { end(); }
          };
          let over = false;
          off = watchLive(Number(req.params.id), (e) => {
            if (e) return put(`data: ${JSON.stringify(e)}\n\n`);
            over = true;
            clearInterval(ping);
            try { ctrl?.close(); } catch {}
          });
          if (!off) return bad("Nothing is running in this conversation", 404);
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              ctrl = c;
              first!.forEach((x) => c.enqueue(x));
              first = null;
              if (over) return c.close();
              ping = setInterval(() => put(": ping\n\n"), 15_000);
            },
            cancel: end,
          });
          return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
        },
      },

      "/api/conversations/:id/stop": {
        // Stops the reply in progress: the model call, a running command, and any OK it's waiting for.
        POST: (req) => {
          const r = running.get(Number(req.params.id));
          if (!r) return bad("Nothing is running in this conversation", 404);
          r.abort();
          return json({ ok: true });
        },
      },

      // The open browser tabs (one per chat that used it), last used first. Empty when the browser is closed.
      "/api/browser": { GET: async () => json(await browserTabs()) },

      "/api/browser/:id": {
        // The latest screenshot of this conversation's browser tab, for the live view.
        // ?fresh=1 takes a new one first; ETag avoids resending identical Retina JPEGs when the page is still.
        GET: async (req) => {
          const id = Number(req.params.id);
          const s = new URL(req.url).searchParams.get("fresh") ? await browserFresh(id) : browserShot(id);
          if (!s) return bad("No browser for this conversation", 404);
          const etag = `"${s.live.v}"`;
          if (req.headers.get("if-none-match") === etag) {
            return new Response(null, { status: 304, headers: { etag, "cache-control": "no-store", "x-page-url": s.live.url } });
          }
          return new Response(new Uint8Array(s.jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "no-store", etag, "x-page-url": s.live.url } });
        },
      },

      "/api/browser/:id/input": {
        // The user clicks, types or scrolls in the live view: straight into the bot's tab.
        POST: async (req) => {
          const err = await browserInput(Number(req.params.id), (await req.json().catch(() => null)) as any);
          return err ? bad(err, err.startsWith("No browser") ? 404 : 400) : json({ ok: true });
        },
      },

      "/api/web": {
        GET: async () => json({ has_key: !!(await webSecrets.get()), from_env: !!process.env.GORK_BRAVE_KEY }),
      },

      "/api/web/key": {
        // Saves the Brave Search key after one real query proves it works; an empty key removes it.
        PUT: async (req) => {
          const body = (await req.json().catch(() => ({}))) as { key?: unknown };
          const key = typeof body.key === "string" ? body.key.trim() : "";
          if (!key) {
            await webSecrets.delete();
            return json({ ok: true });
          }
          const r = await webHttp.fetch("https://api.search.brave.com/res/v1/web/search?q=test&count=1", { headers: { accept: "application/json", "x-subscription-token": key } }).catch(() => null);
          if (!r) return bad("Couldn't reach Brave Search. Check your connection.");
          if (r.status === 401 || r.status === 403 || r.status === 422) return bad("Brave Search didn't accept that key.");
          if (!r.ok && r.status !== 429) return bad(`Brave Search answered ${r.status}.`);
          await webSecrets.set(key);
          return json({ ok: true });
        },
      },

      "/api/memory": {
        GET: () => json(memories(db)),
        // "Use Android for questions like this": the apps save it as a fact, listed and deletable with the rest.
        POST: async (req) => {
          const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
          const text = typeof b?.text === "string" ? b.text.trim() : "";
          const no = factProblem(text);
          return no ? bad(no) : json(addMemory(db, text), 201);
        },
      },

      "/api/memory/:id": {
        PUT: async (req) => {
          const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
          const text = typeof b?.text === "string" ? b.text.trim() : "", no = factProblem(text);
          if (no) return bad(no);
          const m = updateMemory(db, Number(req.params.id), text);
          return m ? json(m) : bad("No such fact", 404);
        },
        DELETE: (req) => (removeMemory(db, Number(req.params.id)) ? json({ ok: true }) : bad("No such fact", 404)),
      },

      // What the user is likely to ask now, learned from what they asked before. Guessing again goes on behind the answer.
      "/api/suggestions": {
        GET: () => {
          void learnSuggestions(db, (system, prompt) => write(system, prompt, AbortSignal.timeout(120_000))).then((fresh) => { if (fresh) events.emit({ type: "suggestions_changed" }); });
          return json(suggestions(db));
        },
      },

      "/api/tasks": {
        GET: () => json(tasks.views()),
      },

      // The task page's wand: a task's prompt, written from its title and what's there now. Not saved here.
      "/api/tasks/describe": {
        POST: async (req) => {
          const b = (await req.json().catch(() => null)) as { title?: unknown; prompt?: unknown; action?: unknown } | null;
          const title = typeof b?.title === "string" ? b.title.trim().slice(0, 200) : "";
          const now = typeof b?.prompt === "string" ? b.prompt.trim().slice(0, 4000) : "";
          if (!title && !now) return bad("Give the task a title or some text first");
          let prompt = "";
          try {
            prompt = await write(b?.action === "remind" ? REMINDER_PROMPT : TASK_PROMPT, `Title: ${title}\nCurrent text: ${now || "(none)"}`, req.signal);
          } catch (e) {
            return bad((e as Error).message, 502);
          }
          prompt = prompt.trim();
          return prompt ? json({ prompt }) : bad("The model sent nothing back; try again", 502);
        },
      },

      "/api/tasks/:id": {
        PUT: async (req) => {
          const t = taskOr404(req.params.id);
          if (!t) return bad("Unknown task", 404);
          const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body) return bad("JSON body required");
          const fields: Parameters<typeof tasks.update>[1] = {};
          for (const k of ["title", "prompt"] as const) {
            if (body[k] === undefined) continue;
            if (typeof body[k] !== "string" || !(body[k] as string).trim()) return bad(`${k} must be non-empty text`);
            fields[k] = (body[k] as string).trim();
          }
          if (body.cron !== undefined || body.at !== undefined) {
            const sched = checkSchedule(body);
            if (typeof sched === "string") return bad(sched);
            Object.assign(fields, sched, { enabled: 1 });
          }
          if (body.enabled !== undefined) {
            if (typeof body.enabled !== "boolean") return bad("enabled must be true or false");
            fields.enabled = body.enabled ? 1 : 0;
            // Pausing clears the next run; resuming a repeating task picks the next time from now.
            if (!body.enabled) fields.next_run_at = null;
            else if (t.cron && !fields.cron) fields.next_run_at = Bun.cron.parse(t.cron, new Date()).getTime();
            else if (t.run_at && !fields.run_at) fields.next_run_at = t.run_at > Date.now() ? t.run_at : null;
          }
          return json(tasks.view(tasks.update(t.id, fields)));
        },
        DELETE: (req) => (tasks.remove(Number(req.params.id)) ? json({ ok: true }) : bad("Unknown task", 404)),
      },

      "/api/tasks/:id/runs": {
        GET: (req) => (taskOr404(req.params.id) ? json(tasks.runs(Number(req.params.id))) : bad("Unknown task", 404)),
      },

      "/api/tasks/:id/run": {
        // Run now. A one-time task that hasn't fired yet counts as done after this.
        POST: (req) => {
          const t = taskOr404(req.params.id);
          if (!t) return bad("Unknown task", 404);
          if (!t.cron) tasks.update(t.id, { next_run_at: null });
          void scheduler.execute(t); // its run (and chat) are recorded before its first await
          return json(tasks.lastRun(t.id), 202);
        },
      },

      "/api/today": {
        GET: () => {
          const midnight = new Date();
          midnight.setHours(0, 0, 0, 0);
          const upcoming = tasks
            .views()
            .filter((t) => t.enabled && t.next_run_at && t.next_run_at < Date.now() + 7 * 86_400_000)
            .slice(0, 6);
          return json({ upcoming, done: tasks.runsSince(midnight.getTime()).filter((r: any) => r.status !== "running") });
        },
      },

      "/api/integrations": {
        GET: async () => {
          const clis = (await engineStatus()).filter((e) => e.installed && !e.error && e.signedIn !== false);
          const model = modelFor(db), { engine: used } = engineFor(model);
          const own = db.bots().find((b) => b.is_master)?.model;
          const no = clis.some((e) => e.id === used.id) ? null : (await engineStatus()).find((e) => e.id === used.id)?.error ?? `${used.name} isn't ready`;
          const brain = { id: "brain", name: "AI model", status: no ? "attention" : "connected", detail: `${no ?? clis.map((e) => e.name).join(", ")} · ${model} by default${own ? `, ${own} for Gork` : ""}` };
          return json([brain, ...(await integrations(db))]);
        },
      },

      "/api/immich": {
        // {url, key}: checked against Immich before saving; an empty url disconnects it.
        PUT: async (req) => {
          const err = await setImmich(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>);
          return err ? bad(err) : json({ ok: true });
        },
      },

      "/api/mail": {
        GET: () => json({ providers: MAIL_PROVIDERS, accounts: mailAccounts(db) }),
      },

      "/api/mail/accounts": {
        // Checks the login (IMAP + SMTP) before saving; the password goes to the keychain.
        POST: async (req) => {
          const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body) return bad("JSON body required");
          const r = await addMailAccount(db, body);
          return typeof r === "string" ? bad(r) : json(r, 201);
        },
      },

      "/api/mail/accounts/:id": {
        DELETE: async (req) => ((await removeMailAccount(db, decodeURIComponent(req.params.id))) ? json({ ok: true }) : bad("No such account", 404)),
      },

      // Payment cards. Only the label, brand, last 4 and expiry ever leave the server; the rest is sealed (payments.ts).
      "/api/cards": {
        GET: () => json(db.cards().map((c) => ({ ...c, handle: handle(c) }))),
        POST: async (req) => {
          const r = validateCard(await req.json().catch(() => null));
          if (typeof r === "string") return bad(r);
          const { sealed, iv } = await seal(r.secret);
          const c = db.addCard(r.card, sealed, iv);
          return json({ ...c, handle: handle(c) }, 201);
        },
      },
      "/api/cards/:id": {
        DELETE: (req) => (db.deleteCard(Number(req.params.id)) ? json({ ok: true }) : bad("No such card", 404)),
      },

      "/api/google": {
        GET: async () => {
          const c = await googleClient().catch(() => null);
          const storage = new Map<string, string | undefined>();
          // Storage is a nicety on the account's row: a slow or failing Google doesn't hold up the page.
          await Promise.all(googleAccounts(db).filter((a) => a.drive && !a.needs_reconnect).map(async (a) => storage.set(a.email, (await driveStorage(db, a.email, 5_000).catch(() => null))?.summary)));
          return json({ client_id: c?.id ?? null, accounts: googleAccounts(db).map((a) => ({ ...a, storage: storage.get(a.email) })) });
        },
      },

      "/api/google/client": {
        PUT: async (req) => {
          const err = await setGoogleClient(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>);
          return err ? bad(err) : json({ ok: true });
        },
      },

      "/api/google/connect": {
        // Returns Google's sign-in URL for the app to open; Google redirects back to /api/google/callback here.
        POST: async (req) => {
          try {
            const origin = new URL(req.url);
            // Google only sends a desktop sign-in back to 127.0.0.1 on the computer it started on. The web page
            // sends the user there anyway, and takes the address it ended on to /api/google/finish.
            const own = ((await req.json().catch(() => null)) as { redirect?: unknown } | null)?.redirect;
            if (typeof own === "string") {
              if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/[\w/-]*$/.test(own)) return bad("redirect must be http://127.0.0.1:<port>/<path>");
              return json({ url: await startGoogleSignIn(own) });
            }
            if (!["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname))
              return bad("Connect Google from the computer Gork runs on. Google only sends the sign-in back to that computer.");
            return json({ url: await startGoogleSignIn(`${origin.origin}/api/google/callback`) });
          } catch (e) {
            return bad((e as Error).message);
          }
        },
      },

      "/api/google/callback": {
        GET: async (req) => {
          const q = new URL(req.url).searchParams;
          const page = (title: string, text: string) =>
            new Response(`<!doctype html><meta charset=utf-8><title>Gork</title><body style="font:16px -apple-system,system-ui;display:grid;place-items:center;height:90vh;text-align:center"><div><h2>${title}</h2><p>${Bun.escapeHTML(text)}</p></div>`, { headers: { "content-type": "text/html" } });
          if (q.get("error")) return page("Not connected", q.get("error") === "access_denied" ? "You cancelled the Google sign-in." : q.get("error")!);
          try {
            const email = await finishGoogleSignIn(db, q.get("state") ?? "", q.get("code") ?? "");
            return page("Connected ✓", `${email} is connected to Gork. You can close this tab.`);
          } catch (e) {
            return page("Not connected", (e as Error).message);
          }
        },
      },

      // The web UI on another device: the sign-in ends on a 127.0.0.1 address that doesn't open there, so the user
      // pastes that address here. {url}: it carries the state and code the callback would have got.
      "/api/google/finish": {
        POST: async (req) => {
          const q = await pastedReturn(req);
          if (typeof q === "string") return bad(q);
          try {
            return json({ ok: true, email: await finishGoogleSignIn(db, q.state, q.code) });
          } catch (e) {
            return bad((e as Error).message);
          }
        },
      },
      "/api/swiggy/finish": {
        POST: async (req) => {
          const q = await pastedReturn(req);
          if (typeof q === "string") return bad(q);
          try {
            await finishSwiggySignIn(q.state, q.code);
            events.emit({ type: "integrations_changed" });
            return json({ ok: true });
          } catch (e) {
            return bad((e as Error).message);
          }
        },
      },

      "/api/swiggy/connect": {
        // Returns Swiggy's sign-in page for the app to open. Swiggy only sends it back to http://localhost, so the
        // web page takes the address it ended on to /api/swiggy/finish.
        POST: async (req) => {
          try {
            const origin = new URL(req.url);
            const own = ((await req.json().catch(() => null)) as { redirect?: unknown } | null)?.redirect;
            if (typeof own === "string") {
              if (!/^http:\/\/localhost:\d{1,5}\/[\w/-]*$/.test(own)) return bad("redirect must be http://localhost:<port>/<path>");
              return json({ url: await startSwiggySignIn(own) });
            }
            if (!["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)) return bad("Connect Swiggy from the computer Gork runs on, or from Gork's web page.");
            return json({ url: await startSwiggySignIn(`http://localhost:${origin.port}/api/swiggy/callback`) });
          } catch (e) {
            return bad((e as Error).message);
          }
        },
        DELETE: async () => (await disconnectSwiggy(), json({ ok: true })),
      },

      "/api/swiggy/callback": {
        GET: async (req) => {
          const q = new URL(req.url).searchParams;
          const page = (title: string, text: string) =>
            new Response(`<!doctype html><meta charset=utf-8><title>Gork</title><body style="font:16px -apple-system,system-ui;display:grid;place-items:center;height:90vh;text-align:center"><div><h2>${title}</h2><p>${Bun.escapeHTML(text)}</p></div>`, { headers: { "content-type": "text/html" } });
          if (q.get("error")) return page("Not connected", q.get("error") === "access_denied" ? "You cancelled the Swiggy sign-in." : q.get("error")!);
          try {
            await finishSwiggySignIn(q.get("state") ?? "", q.get("code") ?? "");
            events.emit({ type: "integrations_changed" });
            return page("Connected ✓", "Swiggy is connected to Gork. You can close this tab.");
          } catch (e) {
            return page("Not connected", (e as Error).message);
          }
        },
      },

      "/api/google/accounts/:email": {
        DELETE: async (req) => ((await removeGoogleAccount(db, decodeURIComponent(req.params.email).toLowerCase())) ? json({ ok: true }) : bad("No such account", 404)),
      },

      "/api/approvals": {
        GET: () => json(approvals.list()),
      },

      "/api/approvals/:id": {
        // {approve: true|false}. 404 when it was already answered or expired.
        POST: async (req) => {
          // A question (ask_user) is answered with {answer: "…"}: one of its options, or the user's own words.
          const body = (await req.json().catch(() => null)) as { approve?: unknown; answer?: unknown } | null;
          if (typeof body?.answer === "string") {
            const a = approvals.get(req.params.id), answer = body.answer.trim().slice(0, 500);
            if (!a) return bad("No such pending approval", 404);
            if (!answer) return bad("answer is empty");
            if (a.options?.length && !a.allow_other && !a.options.includes(answer)) return bad("answer must be one of the options");
            if (a.revived) {
              // The reply that asked ended with a restart: the answer goes in as a message, to the chat the user sees.
              const convo = db.conversation(db.chatRoot(a.conversation_id));
              const r = convo ? await reply(convo, `You asked: “${a.command}”\nMy answer: ${answer}`, []) : bad("Unknown conversation", 404);
              if (!r.ok) return r;
              void r.body?.cancel();
              return json({ ok: true });
            }
            return approvals.answer(a.id, true, answer) ? json({ ok: true }) : bad("No such pending approval", 404);
          }
          if (typeof body?.approve !== "boolean") return bad("approve must be true or false");
          return approvals.answer(req.params.id, body.approve) ? json({ ok: true }) : bad("No such pending approval", 404);
        },
      },

      "/api/events": {
        // Server-sent events: task runs (for notifications), approvals, and "tasks_changed" (to refresh lists).
        GET: (req) => {
          const enc = new TextEncoder();
          let off = () => {};
          const detach = new URL(req.url).searchParams.get("client") === "phone" ? phone.attach() : () => {};
          let ping: ReturnType<typeof setInterval>;
          const stream = new ReadableStream<Uint8Array>({
            start(ctrl) {
              const write = (s: string) => {
                try {
                  ctrl.enqueue(enc.encode(s));
                } catch {
                  close();
                }
              };
              const close = () => {
                off();
                detach();
                clearInterval(ping);
              };
              const emit = (e: GorkEvent) => write(`data: ${JSON.stringify(e.type === "task_run" ? { ...e, task: tasks.view(e.task) } : e)}\n\n`);
              off = events.on(emit);
              ping = setInterval(() => write(": ping\n\n"), 15_000);
              write(": hello\n\n");
              liveSnapshot().forEach(emit); // tasks already running, with their progress so far
              req.signal.addEventListener("abort", close);
            },
            cancel() {
              off();
              detach();
              clearInterval(ping);
            },
          });
          return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
        },
      },

      // Files bots copied from the phone (phone_file_get).
      "/api/files": {
        // An attachment from the app: multipart "file", plus "text" the app read out of it (PDFs).
        POST: async (req) => {
          const form = await req.formData().catch(() => null);
          const file = form?.get("file");
          if (!form || !(file instanceof Blob)) return bad("Send the file as multipart field \"file\"");
          const text = form.get("text");
          const saved = saveUpload((file as File).name || "file", new Uint8Array(await file.arrayBuffer()), file.type, typeof text === "string" ? text : undefined);
          return typeof saved === "string" ? bad(saved, 413) : json(saved);
        },
      },
      "/api/photos/:id": {
        GET: (req) => photoImage(req.params.id, new URL(req.url).searchParams.get("size")),
      },
      "/api/files/:name": {
        GET: (req) => {
          const name = basename(decodeURIComponent(req.params.name));
          const f = Bun.file(join(filesDir(), name));
          // Files come from mail, web pages and phones: one opened as a page here would run as Gork's own page. So they
          // download (pictures still show in an <img>), keep their type, and run nothing.
          const shown = name.replace(/^\d+-/, "");
          return f.size ? new Response(f, { headers: { "content-disposition": `attachment; filename="${shown.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(shown).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'" } }) : bad("No such file", 404);
        },
      },

      "/api/phone/:id": {
        // The phone's answer to a phone_request: {result} or {error}.
        POST: async (req) => {
          const body = (await req.json().catch(() => null)) as { result?: unknown; error?: string } | null;
          if (!body) return bad("JSON body required");
          return phone.answer(req.params.id, body) ? json({ ok: true }) : bad("Nothing is waiting for that answer", 404);
        },
      },

      "/api/settings": {
        GET: async () => {
          const p = provider(db.getSetting("provider"));
          let models: { id: string; name: string; vision?: boolean; provider?: string }[] = [];
          let modelsError: string | undefined;
          try {
            models = (await listModels(db, p)).map((m) => ({ ...m, provider: p.id }));
          } catch (e) {
            modelsError = (e as Error).message;
          }
          // Models of the agent CLIs on this machine ("claude-code:opus", "agy:gemini-4-neon-high"), after OpenCode Go's.
          const [agents, more] = await Promise.all([engineStatus(), agentModels().catch(() => [])]);
          models = [...models, ...more.map(({ id, name, vision, provider }) => ({ id, name, vision, provider }))];
          const model = modelFor(db);
          return json({
            provider: p.id,
            providers: PROVIDERS.map(({ id, name }) => ({ id, name })),
            model,
            models,
            modelsError,
            hasApiKey: !!(await getApiKey()),
            vision: db.getSetting("vision") ?? "auto", // auto: whatever the model's list says
            visionModel: !!models.find((m) => m.id === model)?.vision,
            agents,
          });
        },
        PUT: async (req) => {
          const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
          if (!body) return bad("JSON body required");
          if (body.provider !== undefined) {
            if (!PROVIDERS.some((p) => p.id === body.provider)) return bad(`provider must be one of: ${PROVIDERS.map((p) => p.id).join(", ")}`);
            db.setSetting("provider", body.provider as string);
          }
          if (body.model !== undefined) {
            if (typeof body.model !== "string" || !body.model) return bad("model must be a model id");
            const err = await checkModel(db, body.model);
            if (err) return bad(err);
            db.setSetting("model", body.model);
          }
          if (body.vision !== undefined) {
            if (!["auto", "on", "off"].includes(body.vision as string)) return bad("vision must be auto, on or off");
            db.setSetting("vision", body.vision as string);
          }
          if (typeof body.apiKey === "string" && body.apiKey.trim()) {
            try {
              await secrets.set(SECRET, body.apiKey.trim());
              apiKey = undefined;
              void clisHealth(true).then(() => events.emit({ type: "integrations_changed" }));
            } catch {
              return bad("Couldn't save the key. Set GORK_API_KEY in Gork's environment instead.", 500);
            }
          }
          return json({ ok: true });
        },
      },

      // The agent CLIs on this machine: how they're doing, and installing one.
      "/api/clis/health": { GET: async () => json((await clisHealth()).map((h) => ({ ...h, installing: installing(h.id) }))) },
      "/api/clis/health/check": {
        // ?force=1 asks every CLI again (?id= only that one); without it, answers from the last ten minutes do.
        POST: async (req) => {
          const q = new URL(req.url).searchParams, force = q.get("force") === "1", id = q.get("id");
          const one = id ? engine(id) : undefined;
          if (id && !one) return bad("Unknown CLI", 404);
          return json((one ? [await check(one, force)] : await clisHealth(force)).map((h) => ({ ...h, installing: installing(h.id) })));
        },
      },
      "/api/clis/:id/install": {
        // Runs the CLI's own install script; its output comes back as events: {line}…, then {done, ok, error?}.
        // A second call while one runs joins it. It goes on if the page closes.
        POST: (req) => {
          const id = req.params.id as Engine["id"];
          if (!Object.hasOwn(INSTALLERS, id)) return bad("Unknown CLI", 404);
          const enc = new TextEncoder();
          let off = () => {};
          const stream = new ReadableStream<Uint8Array>({
            start(ctrl) {
              let open = true;
              off = install(id, (e) => {
                if (!open) return;
                try {
                  ctrl.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
                  if ("done" in e) (open = false), ctrl.close(), events.emit({ type: "integrations_changed" });
                } catch {
                  open = false;
                }
              });
            },
            cancel: () => off(),
          });
          return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
        },
      },

      "/api/remote": {
        // Whether the server is reachable from your other devices, and at which address.
        GET: () => json({ ...(remote ? { enabled: true, ...remote } : { enabled: false }), host: hostname().split(".")[0] }),
      },

      "/api/*": () => bad("Not found", 404),
      "/*": webUi,
    }),
    },
    fetch: () => bad("Not found", 404),
  });
  if (!opts.guard) setMcpBase(`http://${local.includes(":") ? `[${local}]` : local}:${server.port}`);
  return server;
}

/** At startup: read what's slow to read, so the first message doesn't wait for it. */
export function warmUp(db: Db) {
  void getApiKey();
  void webSecrets.get();
  void listModels(db, provider(db.getSetting("provider"))).catch(() => {});
  void clisHealth(true).catch(() => {}); // finds the agent CLIs once, so the first turn doesn't wait for it
  void namedPeople().catch(() => {});
  void hasDrive().catch(() => {});
  void swiggyTools().catch(() => {});
  warmMail(db);
}

if (import.meta.main) {
  const dataDir = process.env.GORK_DATA ?? join(homedir(), ".gork");
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(join(dataDir, "gork.db"));
  const port = Number(process.env.GORK_PORT ?? 7777);
  browserConfig.blockPort = port; // a web page open in Gork's own Chrome must not get to press Approve here
  const server = createServer(db, { hostname: process.env.GORK_HOST ?? "127.0.0.1", port });
  console.log(`Gork ${VERSION} (build ${BUILD}) listening on ${server.url}`);
  warmUp(db);
  // Incognito chats the app couldn't erase (killed, or offline when closed) go once nothing's been said for half an hour.
  const sweep = () => { for (const id of db.idleIncognito(30 * 60_000)) if (!running.has(id)) eraseChat(db, id); };
  sweep();
  setInterval(sweep, 5 * 60_000);
  // Also listen on the tailnet (unless GORK_REMOTE=0), letting in only devices of this machine's Tailscale user.
  // Tailscale may start after the server (a laptop logging in), so keep looking until it's there.
  let said = "";
  const say = (line: string) => void (line !== said && console.log((said = line)));
  const listenOnTailnet = async () => {
    const self = await tailnet();
    if (self) {
      try {
        const r = createServer(db, { hostname: self.ip, port, scheduler: false, guard: (ip) => allowed(self, ip) });
        remote = { url: r.url.origin, owner: self.login };
        return say(`Gork on your tailnet at ${r.url} (only ${self.login}'s devices)`);
      } catch (e) {
        say(`Not listening on the tailnet yet: ${(e as Error).message}`);
      }
    } else say("Not listening on the tailnet yet: Tailscale isn't running");
    setTimeout(listenOnTailnet, 15_000);
  };
  if (process.env.GORK_REMOTE !== "0") void listenOnTailnet();
  // Take the Gork Chrome down with us.
  const quit = () => Promise.all([closeBrowser(), shutdownEngines()]).finally(() => process.exit(0));
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, quit);
}
