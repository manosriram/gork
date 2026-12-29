import { useSyncExternalStore } from "react";
import { api, stream } from "./api";
import type { Draft } from "./composer";
import { load } from "./store";
import type { Delegation, FileRef, Job, Message, PlanStep, ShellCard, Step, TaskCard } from "./types";

// Each open job's messages, and the reply being written in it. Kept outside the page, so a reply goes on while you look
// at another one.

export type Live = {
  text: string; steps: Step[]; shell: ShellCard[]; handed: (Delegation & { status: string })[]; tasks: TaskCard[]; plan?: PlanStep[];
  user?: { content: string; files: FileRef[] }; // sent, not saved yet
  done?: Message;
};
export type Chat = { info?: Job & { incognito: boolean }; messages?: Message[]; more: boolean; live?: Live; error?: string; gone?: boolean };

const PAGE = 40;
const chats = new Map<number, Chat>(), readers = new Map<number, AbortController>(), subs = new Set<() => void>();
const none: Chat = { more: false };
const put = (id: number, p: Partial<Chat>) => (chats.set(id, { ...(chats.get(id) ?? none), ...p }), subs.forEach((f) => f()));
export const useChat = (id: number) => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => chats.get(id) ?? none);
/** Incognito jobs of this tab: erased when left. */
export const secret = new Set<number>();

const fresh = (user?: Live["user"]): Live => ({ text: "", steps: [], shell: [], handed: [], tasks: [], user });
const upsert = <T extends { id: string | number }>(list: T[], x: T) => (list.some((y) => y.id === x.id) ? list.map((y) => (y.id === x.id ? x : y)) : [...list, x]);

/** The reply with one more event of its stream worked in. */
export function follow(l: Live, e: any): Live {
  if (typeof e.delta === "string") return { ...l, text: l.text + e.delta };
  if (typeof e.rewind === "string") return { ...l, text: e.rewind };
  if (e.step) return { ...l, steps: upsert(l.steps, e.step) };
  if (e.shell) return { ...l, shell: upsert(l.shell, e.shell) };
  if (e.delegate) return { ...l, handed: upsert(l.handed, e.delegate) };
  if (e.delegateDelta) return { ...l, handed: l.handed.map((d) => (d.id === e.delegateDelta.id ? { ...d, result: d.result + e.delegateDelta.delta } : d)) };
  if (e.task) return { ...l, tasks: upsert(l.tasks, e.task) };
  if (e.plan) return { ...l, plan: e.plan };
  if (e.done) return { ...l, done: e.done };
  return l;
}

async function fetchPage(id: number) {
  const [info, messages] = await Promise.all([api<Chat["info"]>(`/conversations/${id}`), api<Message[]>(`/conversations/${id}/messages?limit=${PAGE}`)]);
  if (info!.incognito) secret.add(id);
  return { info, messages, more: messages.length === PAGE };
}

/** Reads a reply's stream into the chat until it ends, then shows what was saved. */
async function read(id: number, path: string, o: { method?: string; body?: unknown }, live: Live) {
  readers.get(id)?.abort(); // only stops listening: the server's reply goes on, or is replaced there
  const ctrl = new AbortController();
  readers.set(id, ctrl);
  let l = live, due = false, error: string | undefined, began = false;
  put(id, { live: l, error: undefined });
  const show = () => ((due = false), readers.get(id) === ctrl && put(id, { live: l }));
  const later = () => { if (!due) (due = true), requestAnimationFrame(show), setTimeout(() => due && show(), 200); }; // frames stop in a hidden tab
  try {
    await stream(path, { ...o, signal: ctrl.signal }, (e) => {
      began = true;
      if (e.error) error = e.error;
      if (e.user && l.user === undefined && o.method === undefined) return; // attached part-way: it's saved, so it's in the messages
      l = follow(l, e);
      later();
    });
  } catch (e) {
    if (ctrl.signal.aborted) return;
    if (!began && o.method === "POST") {
      // Refused (or never got there): nothing was sent, so the words go back to the box.
      readers.delete(id);
      put(id, { live: undefined });
      throw e;
    }
    // The connection dropped; the reply goes on at the server. Pick it up again.
    setTimeout(() => readers.get(id) === ctrl && void refresh(id), 1500);
    return;
  }
  if (readers.get(id) !== ctrl) return;
  readers.delete(id);
  const page = await fetchPage(id).catch(() => null);
  if (readers.has(id)) return; // a newer message is already going
  if (page) put(id, { ...page, live: undefined, error });
  else put(id, { live: l, error: error ?? "Couldn't load the finished reply. Reload the page." });
  void load.jobs();
}

/** Loads a job's latest messages, and follows its reply when one is being written. */
export async function refresh(id: number): Promise<void> {
  try {
    const page = await fetchPage(id);
    put(id, { ...page, gone: false });
    if (page.info!.state === "working" || page.info!.state === "waiting") {
      await read(id, `/conversations/${id}/live`, {}, fresh()).catch(() => {});
      if (!readers.get(id)?.signal.aborted && chats.get(id)?.live && !readers.has(id)) put(id, { live: undefined });
    } else put(id, { live: undefined });
  } catch (e) {
    if (/Unknown/.test((e as Error).message)) return put(id, { gone: true });
    put(id, { error: (e as Error).message });
  }
}
export const reading = (id: number) => readers.has(id);

/** Sends a message. Resolves once Gork has it; the reply streams into the chat. */
export function send(id: number, d: Pick<Draft, "content" | "files">): Promise<void> {
  return new Promise((ok, no) => {
    const live = fresh({ content: d.content, files: d.files });
    read(id, `/conversations/${id}/messages`, { method: "POST", body: { content: d.content, attachments: d.files.map(({ name, url }) => ({ name, url })) } }, live).then(ok, no);
    const t = setInterval(() => { const c = chats.get(id); if (!c?.live || c.live.text || c.live.steps.length || c.live.handed.length) clearInterval(t), ok(); }, 100);
    setTimeout(ok, 1500);
  });
}

export async function older(id: number) {
  const c = chats.get(id), first = c?.messages?.[0]?.id;
  if (!first) return;
  const page = await api<Message[]>(`/conversations/${id}/messages?limit=${PAGE}&before=${first}`);
  const now = chats.get(id)!;
  put(id, { messages: [...page, ...now.messages!], more: page.length === PAGE });
}

/** Erases an incognito job left behind. */
export function erase(id: number, leaving = false) {
  if (!secret.delete(id)) return;
  readers.get(id)?.abort();
  readers.delete(id);
  void fetch(`/api/conversations/${id}`, { method: "DELETE", keepalive: leaving }).catch(() => {});
  chats.delete(id);
}
