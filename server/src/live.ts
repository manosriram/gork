// What each reply in progress has sent so far, so a page opened (or reloaded) part-way shows it from its start.

type Watcher = (e: object | null) => void; // null: the reply ended
type Live = { sent: any[]; watchers: Set<Watcher> };
const live = new Map<number, Live>();

/** Starts a chat's reply. A reply still going in that chat is replaced, and its watchers let go. */
export function goLive(id: number) {
  const mine: Live = { sent: [], watchers: new Set() };
  const end = (l: Live) => (l.watchers.forEach((w) => w(null)), l.watchers.clear());
  const old = live.get(id);
  if (old) end(old);
  live.set(id, mine);
  return {
    send(e: any) {
      const last = mine.sent.at(-1);
      if (typeof e.delta === "string" && typeof last?.delta === "string") mine.sent[mine.sent.length - 1] = { delta: last.delta + e.delta };
      else mine.sent.push(e);
      mine.watchers.forEach((w) => w(e));
    },
    end() {
      if (live.get(id) === mine) live.delete(id);
      end(mine);
    },
  };
}

/** Sends `w` the reply so far, then what follows. Returns how to stop, or null when nothing is running. */
export function watchLive(id: number, w: Watcher): (() => void) | null {
  const l = live.get(id);
  if (!l) return null;
  l.sent.forEach((e) => w(e));
  l.watchers.add(w);
  return () => void l.watchers.delete(w);
}
