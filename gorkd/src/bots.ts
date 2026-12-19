import { BLOCKS, GORK_BLOCK, MOODS, SHAPES, SKILLS, AUTONOMY, validateBot, type Bot, type BotInput, type Db } from "./db";
import type { Tool, ToolCall } from "./llm";
import { checkModel, listModels, provider } from "./providers";
import { askApproval, type ShellCard } from "./shell";
import { events } from "./tasks";

/** Gork's own tool for the user's bots: list, create, change and delete them from chat. Deleting always asks. */
export const botsTool: Tool = {
  type: "function",
  function: {
    name: "manage_bots",
    description: "List, create, change or delete the user's bots (not Gork). Use this, not delegate, when the user asks to change the bots themselves: their name, description, colour, avatar, skills independence or model, or to add or remove bots. Deleting asks the user first.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "update", "delete"] },
        bots: { type: "array", items: { type: "string" }, description: "update: the one bot id; delete: every bot id to delete" },
        name: { type: "string" },
        persona: { type: "string", description: "The bot's description: who it is and what its job is, in second person (\"You are …\")" },
        tone: { type: "string", description: "Avatar colour as hex, e.g. #FF3B30 for red. Light blue #98C6F5 is Gork's own and is refused." },
        shape: { type: "string", enum: [...SHAPES] },
        mood: { type: "string", enum: [...MOODS] },
        character: { type: "string", enum: BLOCKS.filter((b) => b !== GORK_BLOCK) },
        skills: { type: "array", items: { type: "string", enum: [...SKILLS] } },
        autonomy: { type: "string", enum: [...AUTONOMY] },
        model: { type: "string", description: 'The model the bot thinks with: an id from app_settings, or "default" for the default model in Settings' },
      },
      required: ["action"],
    },
  },
};

const line = (b: Bot) => `- ${b.id}: ${b.name}, colour ${b.tone}, ${b.character}, ${b.shape}, ${b.mood}, skills: ${b.skills.join(", ") || "none"}, ${b.autonomy}, model ${b.model ?? "default"}. ${b.persona.slice(0, 120)}`;
const changed = () => events.emit({ type: "bots_changed" });

export async function runBotsTool(db: Db, gork: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<{ result: string; card?: ShellCard }> {
  let a: any;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments weren't valid JSON" };
  }
  const others = db.bots().filter((b) => !b.is_master);
  const ids: string[] = Array.isArray(a.bots) ? a.bots.filter((x: unknown) => typeof x === "string") : [];
  const unknown = ids.filter((id) => !others.some((b) => b.id === id));
  if (unknown.length) return { result: `Error: no such bot: ${unknown.join(", ")}. The bots are: ${others.map((b) => b.id).join(", ") || "none"}` };
  // auto_mode stays app-only: it skips approvals, and a bot shouldn't switch those off.
  const { action, bots: _, auto_mode: __, model, ...fields } = a;
  if (model !== undefined) {
    if (typeof model !== "string" || !model.trim()) return { result: 'Error: model must be a model id, or "default"' };
    if (model === "default") fields.model = null;
    else {
      const err = await checkModel(db, model);
      if (err) return { result: `Error: ${err} app_settings lists them.` };
      fields.model = model;
    }
  }
  if (fields.character === GORK_BLOCK || fields.character === "aura_gork") return { result: "Error: that avatar is Gork's own" };

  switch (action) {
    case "list":
      return { result: others.length ? others.map(line).join("\n") : "There are no bots besides you." };
    case "create": {
      const v = validateBot(fields, false);
      if (typeof v === "string") return { result: `Error: ${v}` };
      const b = db.createBot({ tone: "#FFD166", shape: "circle", mood: "happy", character: "block_cube", skills: [], autonomy: "auto", auto_mode: false, model: null, ...v } as BotInput);
      changed();
      return { result: `Created:\n${line(b)}` };
    }
    case "update": {
      if (ids.length !== 1) return { result: "Error: update takes exactly one bot id in bots" };
      const v = validateBot(fields, true);
      if (typeof v === "string") return { result: `Error: ${v}` };
      if (!Object.keys(v).length) return { result: "Error: nothing to change" };
      const b = db.updateBot(ids[0], v);
      changed();
      return { result: `Updated:\n${line(b)}` };
    }
    case "delete": {
      if (!ids.length) return { result: "Error: say which bots to delete in bots" };
      const names = ids.map((id) => others.find((b) => b.id === id)!.name);
      const c: ShellCard = { id: call.id, kind: "bots", command: `Delete ${names.join(", ")}`, reason: ids.length > 1 ? `Delete ${ids.length} bots and their chats` : "Delete a bot and its chats", status: "running" };
      if (!(await askApproval(gork, c, conversationId, card))) return { result: "The user did not approve, so nothing was deleted.", card: { ...c, status: "denied" } };
      for (const id of ids) db.deleteBot(id);
      changed();
      const done = { ...c, status: "done" as const };
      card(done);
      return { result: `Deleted ${names.join(", ")}.`, card: done };
    }
  }
  return { result: "Error: action must be list, create, update or delete" };
}

// ---- Gork's view of Settings: the default model and pictures (keys and accounts stay in the app) ----

export const settingsTool: Tool = {
  type: "function",
  function: {
    name: "app_settings",
    description: "See or change the app's settings: the default model every bot without its own uses, and whether bots get pictures. get also lists the models there are. API keys and accounts can only be changed in the app.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "set"] },
        model: { type: "string", description: "set: the new default model id" },
        vision: { type: "string", enum: ["auto", "on", "off"], description: "set: auto follows what the model takes; on or off forces it" },
      },
      required: ["action"],
    },
  },
};

export async function runSettingsTool(db: Db, call: ToolCall): Promise<string> {
  let a: any;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments weren't valid JSON";
  }
  const p = provider(db.getSetting("provider"));
  if (a.action === "set") {
    if (a.model === undefined && a.vision === undefined) return "Error: give model or vision to change";
    if (a.vision !== undefined && !["auto", "on", "off"].includes(a.vision)) return "Error: vision must be auto, on or off";
    if (a.model !== undefined) {
      const err = typeof a.model === "string" && a.model ? await checkModel(db, a.model) : "model must be a model id";
      if (err) return `Error: ${err}`;
      db.setSetting("model", a.model);
    }
    if (a.vision !== undefined) db.setSetting("vision", a.vision);
  }
  const models = await listModels(db, p).catch(() => []);
  const model = db.getSetting("model") ?? p.defaultModel;
  return [
    `${a.action === "set" ? "Saved. " : ""}Default model: ${model}. Pictures: ${db.getSetting("vision") ?? "auto"}.`,
    `Models (${p.name}): ${models.map((m) => `${m.id}${m.vision ? " (pictures)" : ""}`).join(", ") || "couldn't load the list"}`,
  ].join("\n");
}
