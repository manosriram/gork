import { api } from "./api";
import { secret, send } from "./chats";
import { go } from "./route";
import { attempt, load, toast } from "./store";
import type { Draft } from "./types";

/** Makes a job, sends its first message and opens its page. */
export const startJob = (d: Draft) => attempt((async () => {
  const { id } = await api<{ id: number }>("/bots/gork/conversations", "POST", d.incognito ? { incognito: true } : {});
  if (d.incognito) secret.add(id);
  send(id, d).catch((e: Error) => (toast(e.message, { bad: true }), go("/", { text: d.content })));
  go(`/job/${id}`);
  void load.jobs();
})());
