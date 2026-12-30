import type { Bot } from "./types";

/** What of a skill can be changed. */
export type Look = Pick<Bot, "name" | "persona" | "use_for" | "skills" | "autonomy" | "auto_mode" | "native_tools" | "model"> & { icon?: string };
export const BLANK: Look = { name: "", persona: "", use_for: "", skills: [], autonomy: "balanced", auto_mode: false, native_tools: false, model: null };
export const lookOf = (b: Bot): Look => ({ name: b.name, persona: b.persona, use_for: b.use_for, skills: b.skills, autonomy: b.autonomy, auto_mode: !!b.auto_mode, native_tools: !!b.native_tools, model: b.model });
