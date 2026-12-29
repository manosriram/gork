import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Approval, Bot, Cli, Integration, Job, Settings, Task } from "./types";

// What several pages show, kept fresh by gorkd's events (/api/events).

type State = {
  online: boolean | null; // null: still connecting
  host: string;
  jobs: Job[] | null; approvals: Approval[]; bots: Bot[] | null; tasks: Task[] | null; clis: Cli[] | null; settings: Settings | null; integrations: Integration[] | null;
  toast: { text: string; bad?: boolean; job?: number; n: number } | null;
};
let s: State = { online: null, host: "", jobs: null, approvals: [], bots: null, tasks: null, clis: null, settings: null, integrations: null, toast: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => ((s = { ...s, ...p }), subs.forEach((f) => f()));
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => pick(s));
export const state = () => s;

let limit = 80;
/** Loads one list. Calls close together become one, and one that fails leaves what's shown. */
const loader = <K extends keyof State>(key: K, path: () => string) => {
  let going: Promise<void> | null = null, again = false;
  return (): Promise<void> => {
    if (going) return (again = true), going;
    const once = (): Promise<void> => api<State[K]>(path()).then((v) => set({ [key]: v } as Pick<State, K>), () => {}).then(() => (again ? ((again = false), once()) : undefined));
    return (going = once().finally(() => (going = null)));
  };
};
export const load = {
  jobs: loader("jobs", () => `/conversations?limit=${limit}`),
  approvals: loader("approvals", () => "/approvals"),
  bots: loader("bots", () => "/bots"),
  tasks: loader("tasks", () => "/tasks"),
  clis: loader("clis", () => "/clis/health"),
  settings: loader("settings", () => "/settings"),
  integrations: loader("integrations", () => "/integrations"),
};
export const moreJobs = () => ((limit += 100), load.jobs());
export const jobLimit = () => limit;
export const setClis = (list: Cli[]) => set({ clis: s.clis ? s.clis.map((c) => list.find((x) => x.id === c.id) ?? c) : list });

let toasts = 0, hide: ReturnType<typeof setTimeout>;
export function toast(text: string, o: { bad?: boolean; job?: number } = {}) {
  set({ toast: { text, ...o, n: ++toasts } });
  clearTimeout(hide);
  hide = setTimeout(() => set({ toast: null }), o.bad || o.job ? 8000 : 4000);
}
export const closeToast = () => set({ toast: null });
/** Runs an action and says so when it fails. True when it worked. */
export const attempt = (job: Promise<unknown>) => job.then(() => true, (e: Error) => (toast(e.message, { bad: true }), false));

const everything = () => void [load.jobs(), load.approvals(), load.bots(), load.tasks(), load.clis(), load.settings(), load.integrations()];

/** Browser notifications, when the user turned them on and this page isn't in front. */
function tell(title: string, body: string, job: number | null) {
  if (document.visibilityState === "visible") return toast(body ? `${title}: ${body}` : title, { job: job ?? undefined });
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const n = new Notification(title, { body, icon: "/avatars/idle.png", tag: `gork-${job ?? title}` });
  n.onclick = () => (window.focus(), job && window.dispatchEvent(new CustomEvent("gork:open", { detail: job })), n.close());
}

export function connect(): () => void {
  void api<{ host?: string }>("/remote").then((r) => set({ host: r.host ?? "" }), () => {});
  const es = new EventSource("/api/events");
  es.onopen = () => (set({ online: true }), everything());
  es.onerror = () => set({ online: false }); // it keeps trying by itself
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    switch (e.type) {
      case "tasks_changed": return void load.tasks();
      case "task_run":
        void load.tasks(), void load.jobs();
        if (e.run.status !== "running" && !e.run.quiet) tell(e.task.title, e.run.summary.split("\n")[0].slice(0, 140), e.run.conversation_id);
        return;
      case "approval":
        void load.approvals(), void load.jobs();
        if (document.visibilityState !== "visible") tell("Gork needs you", (e.approval.reason || e.approval.command).split("\n")[0], e.approval.conversation_id);
        return;
      case "approval_done": return void [load.approvals(), load.jobs()];
      case "chats_changed": return void load.jobs();
      case "bots_changed": return void load.bots();
      case "google_changed": case "integrations_changed": return void [load.integrations(), load.clis(), load.settings()];
      case "notify": return tell(e.title, e.body, e.conversation_id);
    }
  };
  // A working job's note ("Reading mail…") moves without an event.
  const t = setInterval(() => s.online && document.visibilityState === "visible" && s.jobs?.some((j) => j.state === "working" || j.state === "waiting") && void load.jobs(), 3000);
  return () => (es.close(), clearInterval(t));
}
