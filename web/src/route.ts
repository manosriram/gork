import { ref } from "vue";

/** The page's address: /, /job/12, /repeats, /repeats/new, /skills/mail, /settings/memory. */
export const path = ref(location.pathname);
const look = () => void (path.value = location.pathname);
addEventListener("popstate", look);

let carried: string | undefined;
/** Opens a page. `text` is carried to the New job box. */
export function go(to: string, o: { text?: string; replace?: boolean } = {}) {
  carried = o.text;
  if (to !== location.pathname) history[o.replace ? "replaceState" : "pushState"](null, "", to);
  navOpen.value = false;
  look();
}
export const takeCarried = () => { const t = carried; carried = undefined; return t; };

/** A phone-sized window: lists and what's picked in them are pages of their own. */
const phone = matchMedia("(max-width:760px)");
export const narrow = ref(phone.matches);
phone.addEventListener("change", () => (narrow.value = phone.matches));

/** The job list, on a phone: it slides in over the page. */
export const navOpen = ref(false);
