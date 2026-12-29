import { reactive, ref, shallowRef } from "vue";
import { api } from "./api";
import { attempt } from "./store";

/** A form's values, and a submit that shows when it's working and empties the form when it worked. */
export function useForm<T extends Record<string, string>>(start: T, run: (v: T) => Promise<unknown>) {
  const v = reactive({ ...start }) as T, busy = ref(false);
  const submit = async () => {
    if (busy.value) return;
    busy.value = true;
    if (await attempt(run({ ...v }))) Object.assign(v, start);
    busy.value = false;
  };
  return { v, busy, submit };
}

/** What the server says at `path`, now and each time `look` is called. */
export function useLoad<T>(path: string, quiet = false) {
  const data = shallowRef<T | null>(null);
  const look = () => { const r = api<T>(path).then((x) => void (data.value = x)); void (quiet ? r.catch(() => {}) : attempt(r)); };
  look();
  return { data, look };
}
