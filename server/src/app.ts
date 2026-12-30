import { rmSync } from "node:fs";
import { check, clisHealth, signInCommand } from "./agents/health";
import { install, INSTALLERS, installing } from "./agents/install";
import { chatKey, engine, engines, eraseSession, modelsOf, modelsReadAt, refreshModels } from "./agents/registry";
import type { Engine } from "./agents/types";
import { closeTabs } from "./browser";
import type { Bot, Db } from "./db";
import { googleAccounts, removeGoogleAccount } from "./google";
import { integrations, setImmich } from "./integrations";
import { mailAccounts, removeMailAccount } from "./mail";
import { fileAt } from "./phone";
import { checkModel, listModels, provider, refreshProvider } from "./providers";
import { askApproval, running, type ShellCard } from "./shell";
import { forgetSuggestions } from "./suggest";
import { disconnectSwiggy } from "./swiggy";
import { events } from "./tasks";
import type { Tool, ToolCall } from "./types";
import { webSecrets } from "./web";

// ---- The app itself, from a chat: what its Settings and job pages change, Gork can change too ----
// Three things stay with the user: giving a password, key or card (it would end up in the chat and with the model
// provider), signing in, and a browser's own permissions. What can't be undone, runs an installer or gives a skill more
// freedom shows an approval first, in Auto mode too.

/** The page's themes (web/src/theme.ts). */
export const LOOKS = { light: ["cloud", "linen", "sage", "blush", "lilac", "riso", "clay", "paper", "azulejo", "banknote"], dark: ["slate", "midnight", "forest", "mocha", "dusk", "pixel", "embroidery", "blueprint", "linocut", "glass"] };
const CLIS = Object.keys(INSTALLERS) as Engine["id"][];
const DISCONNECT = ["google", "email", "swiggy", "immich", "brave", "card"] as const;

export type Ask = { bot: Bot; conversationId: number; card: (c: ShellCard) => void };
type Out = { result: string; card?: ShellCard };

/** Shows an approval, and does the thing once the user agrees. */
export async function withOk(o: Ask, id: string, reason: string, command: string, run: () => string | Promise<string>): Promise<Out> {
  const c: ShellCard = { id, kind: "bots", command, reason, status: "running" };
  if (!(await askApproval(o.bot, c, o.conversationId, o.card))) return { result: "The user did not approve, so nothing changed.", card: { ...c, status: "denied" } };
  const result = await run(), done = { ...c, status: "done" as const };
  o.card(done);
  return { result, card: done };
}

export const settingsTool: Tool = {
  type: "function",
  function: {
    name: "app_settings",
    description: `See and change Gork's own settings. Use it whenever the user asks to change the app itself.
get: the default model, pictures, each agent CLI (Claude Code, Antigravity, OpenCode) with its status and models, and what's connected.
set: the default model or pictures. refresh_models: reads a CLI's model list again ("refresh the Claude models"). check_cli: checks a CLI again.
install_cli: installs or updates a CLI (asks the user). appearance: light or dark, and the theme, on the Gork pages open now.
disconnect: removes an account, key or card (asks the user). refresh_suggestions: forgets the home page's guesses, so new ones are made.
Adding an account, key, password or card, and signing in, is done by the user in Settings › Connections or Agent CLIs: never ask for a secret in the chat.`,
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "set", "refresh_models", "check_cli", "install_cli", "appearance", "disconnect", "refresh_suggestions"] },
        model: { type: "string", description: "set: the new default model id" },
        vision: { type: "string", enum: ["auto", "on", "off"], description: "set: auto follows what the model takes; on or off forces it" },
        cli: { type: "string", enum: CLIS, description: "refresh_models, check_cli (leave out for all of them), install_cli" },
        mode: { type: "string", enum: ["auto", "light", "dark"], description: "appearance: auto follows the device" },
        light: { type: "string", enum: LOOKS.light, description: "appearance: the theme used when it's light (from riso on, painted: Risograph, clay, cut paper, azulejo tiles, banknote)" },
        dark: { type: "string", enum: LOOKS.dark, description: "appearance: the theme used when it's dark (from pixel on, painted: pixel art, embroidery, blueprint, linocut, stained glass)" },
        what: { type: "string", enum: [...DISCONNECT], description: "disconnect" },
        id: { type: "string", description: "disconnect: which Google account or mailbox (its address), or the card's last 4 digits" },
      },
      required: ["action"],
    },
  },
};

const parse = (call: ToolCall): any => { try { return JSON.parse(call.arguments || "{}"); } catch { return null; } };

export async function runSettingsTool(db: Db, call: ToolCall, o: Ask): Promise<Out> {
  const a = parse(call);
  if (!a) return { result: "Error: arguments weren't valid JSON" };
  const err = (m: string): Out => ({ result: `Error: ${m}` });
  if (a.cli !== undefined && !CLIS.includes(a.cli)) return err(`cli must be one of: ${CLIS.join(", ")}`);
  const some = () => (a.cli ? engines().filter((e) => e.id === a.cli) : engines());
  switch (a.action) {
    case "get":
      return { result: await overview(db) };
    case "set": {
      if (a.model === undefined && a.vision === undefined) return err("give model or vision to change");
      if (a.vision !== undefined && !["auto", "on", "off"].includes(a.vision)) return err("vision must be auto, on or off");
      if (a.model !== undefined) {
        const no = typeof a.model === "string" && a.model ? await checkModel(db, a.model) : "model must be a model id";
        if (no) return err(no);
        db.setSetting("model", a.model);
      }
      if (a.vision !== undefined) db.setSetting("vision", a.vision);
      events.emit({ type: "integrations_changed" });
      return { result: `Saved. ${defaults(db)}` };
    }
    case "refresh_models": {
      const lines = await Promise.all(some().map(async (e) => {
        if (e.id === "opencode") {
          const p = provider(db.getSetting("provider")), list = await refreshProvider(db, p).catch((x) => (x as Error).message);
          return typeof list === "string" ? `${p.name}: couldn't read the list (${list}). The one from before stays.` : `${p.name}: ${list.length} models: ${list.map((m) => m.id).join(", ")}`;
        }
        const s = await e.probe(true).catch((x) => ({ installed: true, error: (x as Error).message }));
        if (!s.installed || s.error) return `${e.name}: ${s.error ?? "not installed"} The list from before stays.`;
        const had = new Set((await modelsOf(e)).map((m) => m.id)), list = await refreshModels(e);
        if (!list) return `${e.name}: it didn't give a list. The one from before stays.`;
        const fresh = list.filter((m) => !had.has(m.id)), gone = [...had].filter((x) => !list.some((m) => m.id === x));
        return `${e.name}: ${list.length} models, read just now. ${fresh.length || gone.length ? [fresh.length && `New: ${fresh.map((m) => m.name).join(", ")}.`, gone.length && `Gone: ${gone.join(", ")}.`].filter(Boolean).join(" ") : "Nothing changed."} ${list.map((m) => `${e.id}:${m.id} (${m.name})`).join(", ")}`;
      }));
      events.emit({ type: "integrations_changed" });
      return { result: lines.join("\n") };
    }
    case "check_cli": {
      const lines = await Promise.all(some().map(async (e) => health(await check(e, true))));
      events.emit({ type: "integrations_changed" });
      return { result: lines.join("\n") };
    }
    case "install_cli": {
      const e = a.cli && engine(a.cli);
      if (!e) return err("say which cli to install");
      if (installing(e.id)) return { result: `${e.name} is being installed already.` };
      return withOk(o, call.id, `Install or update ${e.name}`, `Run ${INSTALLERS[e.id].url} on the server`, async () => {
        const end = await new Promise<{ ok: boolean; error?: string }>((done) => install(e.id, (x) => "done" in x && done(x)));
        events.emit({ type: "integrations_changed" });
        return end.ok ? `Installed. ${health(await check(e))}` : `Error: it didn't install${end.error ? `: ${end.error}` : ""}`;
      });
    }
    case "appearance": {
      const pick: { mode?: string; light?: string; dark?: string } = {};
      for (const [k, list] of [["mode", ["auto", "light", "dark"]], ["light", LOOKS.light], ["dark", LOOKS.dark]] as const) {
        if (a[k] === undefined) continue;
        if (!(list as readonly string[]).includes(a[k])) return err(`${k} must be one of: ${list.join(", ")}`);
        pick[k] = a[k];
      }
      if (!Object.keys(pick).length) return err("give mode, light or dark");
      events.emit({ type: "appearance", ...pick });
      return { result: "Changed on every Gork web page that's open now. Each browser keeps its own choice, so one that's closed stays as it was; the Android app follows the phone." };
    }
    case "disconnect":
      return disconnect(db, call, a, o);
    case "refresh_suggestions":
      forgetSuggestions(db);
      return { result: "Forgot the guesses. The home page shows the user's own frequent asks until new guesses are made, a few minutes from now." };
  }
  return err(`action must be one of: ${(settingsTool.function.parameters as any).properties.action.enum.join(", ")}`);
}

const defaults = (db: Db) => `Default model: ${db.getSetting("model") ?? provider(db.getSetting("provider")).defaultModel}. Pictures: ${db.getSetting("vision") ?? "auto"}.`;
const health = (h: Awaited<ReturnType<typeof check>>) => `${h.name}: ${{ healthy: "ready", needs_auth: "signed out", not_installed: "not installed", degraded: "not answering properly" }[h.status]}${h.version ? `, version ${h.version}` : ""}${h.error ? `. ${h.error}` : ""}${h.status === "needs_auth" && signInCommand(h.id) ? ` The user signs in with: ${signInCommand(h.id)}` : ""}`;

async function overview(db: Db): Promise<string> {
  const p = provider(db.getSetting("provider"));
  const [clis, own, links] = await Promise.all([clisHealth(), listModels(db, p).catch(() => []), integrations(db)]);
  const lists = await Promise.all(engines().filter((e) => e.id !== "opencode" && clis.some((h) => h.id === e.id && h.installed)).map(async (e) => {
    const at = modelsReadAt(e);
    return `Models (${e.name}${at ? `, read ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}): ${(await modelsOf(e)).map((m) => `${e.id}:${m.id} (${m.name})`).join(", ")}`;
  }));
  return [
    defaults(db), ...clis.map(health),
    `Models (${p.name}): ${own.map((m) => `${m.id}${m.vision ? " (pictures)" : ""}`).join(", ") || "couldn't load the list"}`, ...lists,
    `Connections:\n${links.map((i) => `- ${i.name}: ${i.status === "off" ? "off" : i.status}. ${i.detail}`).join("\n")}`,
  ].join("\n");
}

async function disconnect(db: Db, call: ToolCall, a: any, o: Ask): Promise<Out> {
  const id = typeof a.id === "string" ? a.id.trim().toLowerCase() : "";
  /** The one meant: by its name, or the only one there is. */
  const one = <T>(list: T[], name: (x: T) => string, what: string): T | string => {
    const hit = id ? list.filter((x) => name(x).toLowerCase() === id) : list;
    return hit.length === 1 ? hit[0] : list.length ? `say which ${what} in id: ${list.map(name).join(", ")}` : `there's no ${what} to remove`;
  };
  const go = async (reason: string, command: string, run: () => unknown) => {
    const r = await withOk(o, call.id, reason, command, async () => (await run(), "Removed."));
    if (r.card?.status === "done") events.emit({ type: "integrations_changed" });
    return r;
  };
  switch (a.what as (typeof DISCONNECT)[number]) {
    case "google": {
      const g = one(googleAccounts(db), (x) => x.email, "Google account");
      return typeof g === "string" ? { result: `Error: ${g}` } : go("Disconnect Google", `Disconnect ${g.email}`, () => removeGoogleAccount(db, g.email));
    }
    case "email": {
      const m = one(mailAccounts(db), (x) => x.email, "mailbox");
      return typeof m === "string" ? { result: `Error: ${m}` } : go("Remove a mailbox", `Remove ${m.email} from Gork`, () => removeMailAccount(db, m.id));
    }
    case "card": {
      const c = one(db.cards(), (x) => x.last4, "card");
      return typeof c === "string" ? { result: `Error: ${c}` } : go("Remove a card", `Remove the ${c.brand} card ending ${c.last4}`, () => db.deleteCard(c.id));
    }
    case "swiggy": return go("Disconnect Swiggy", "Sign Gork out of Swiggy", disconnectSwiggy);
    case "immich": return go("Disconnect Immich", "Remove Immich and its key", () => setImmich({ url: "" }));
    case "brave": return go("Remove the Brave Search key", "Turn web search off", () => webSecrets.delete());
  }
  return { result: `Error: what must be one of: ${DISCONNECT.join(", ")}` };
}

// ---- Chats (the web page calls them jobs) ----

export const chatsTool: Tool = {
  type: "function",
  function: {
    name: "manage_chats",
    description: "List, rename, stop or delete the user's chats (the app calls them jobs). list: the latest ones with their ids; use search_chats to find one by what was said. delete asks the user first and can't be undone. This chat itself can be renamed, not deleted.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "rename", "stop", "delete"] },
        ids: { type: "array", items: { type: "number" }, description: "rename and stop: the one chat id; delete: every chat id to delete. rename without ids: this chat" },
        title: { type: "string", description: "rename: the new name, at most 60 characters" },
      },
      required: ["action"],
    },
  },
};

export async function runChatsTool(db: Db, call: ToolCall, o: Ask): Promise<Out> {
  const a = parse(call);
  if (!a) return { result: "Error: arguments weren't valid JSON" };
  if (a.action === "list") {
    const list = db.recentConversations(40);
    return { result: list.map((c) => `- ${c.id}: ${c.title} (last used ${c.last_at} UTC${c.id === o.conversationId ? ", this chat" : ""}${running.has(c.id) ? ", working" : ""})`).join("\n") || "There are no chats." };
  }
  const given: number[] = Array.isArray(a.ids) ? [...new Set<number>(a.ids.map(Number))] : [];
  const ids = !given.length && a.action === "rename" ? [o.conversationId] : given;
  // An incognito chat is nobody's business outside it.
  const missing = ids.filter((id) => { const c = db.conversation(id); return !c || (c.incognito && id !== o.conversationId); });
  if (!ids.length || missing.length) return { result: missing.length ? `Error: no chat ${missing.join(", ")}` : "Error: give the chat's id in ids" };
  if (a.action !== "delete" && ids.length !== 1) return { result: `Error: ${a.action} takes one chat` };
  switch (a.action) {
    case "rename": {
      const title = typeof a.title === "string" ? a.title.trim().slice(0, 60) : "";
      if (!title) return { result: "Error: a chat needs a name" };
      db.setTitle(ids[0], title);
      events.emit({ type: "chats_changed" });
      return { result: `Renamed to “${title}”.` };
    }
    case "stop": {
      if (ids[0] === o.conversationId) return { result: "Error: that's this chat; just end your reply" };
      const r = running.get(ids[0]);
      r?.abort();
      return { result: r ? "Stopped." : "Nothing is running in it." };
    }
    case "delete": {
      if (db.chatFamily(o.conversationId).some((id) => ids.includes(id))) return { result: "Error: this chat can't delete itself; the user can, under Details" };
      const names = ids.map((id) => db.conversation(id)!.title);
      return withOk(o, call.id, ids.length > 1 ? `Delete ${ids.length} jobs` : "Delete a job", `Delete ${names.join(", ")}`, () => {
        const gone = ids.filter((id) => eraseChat(db, id, true));
        events.emit({ type: "chats_changed" });
        return `Deleted ${gone.length} ${gone.length === 1 ? "chat" : "chats"}.`;
      });
    }
  }
  return { result: "Error: action must be list, rename, stop or delete" };
}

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
