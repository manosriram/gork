import { useSyncExternalStore } from "react";

// The page's address: /, /job/12, /repeats, /skills/mail, /settings.
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
addEventListener("popstate", tell);

/** Something to carry to the next page: words for the New job box. */
export let carried: string | undefined;
export function go(path: string, o: { text?: string; replace?: boolean } = {}) {
  carried = o.text;
  if (path !== location.pathname) history[o.replace ? "replaceState" : "pushState"](null, "", path);
  document.querySelector(".app")?.classList.remove("navopen");
  tell();
}
export const takeCarried = () => { const t = carried; carried = undefined; return t; };
export const useRoute = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => location.pathname);

/** An in-page link: middle click and "open in new tab" still work. */
export const link = (path: string) => ({
  href: path,
  onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    go(path);
  },
});
