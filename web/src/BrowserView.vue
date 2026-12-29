<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { api } from "./api";
import Icon from "./ui/Icon.vue";

// The skill's browser tab, live: clicks, typing and scrolling go into it, for what only the user can do (a captcha, a login).
const { id } = defineProps<{ id: number }>();
defineEmits<{ close: [] }>();
const KEYS = ["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Delete", "PageUp", "PageDown"];

const src = ref(""), url = ref(""), gone = ref(false), text = ref("");
let on = true, etag = "", timer: ReturnType<typeof setTimeout>;
async function look() {
  clearTimeout(timer);
  const r = await fetch(`/api/browser/${id}?fresh=1`, { headers: etag ? { "if-none-match": etag } : {} }).catch(() => null);
  if (!on) return;
  if (r?.status === 404) gone.value = true;
  else if (r?.status === 200) {
    etag = r.headers.get("etag") ?? "";
    url.value = r.headers.get("x-page-url") ?? "";
    const next = URL.createObjectURL(await r.blob());
    if (!on) return URL.revokeObjectURL(next);
    if (src.value) URL.revokeObjectURL(src.value);
    src.value = next, gone.value = false;
  }
  clearTimeout(timer);
  timer = setTimeout(look, 1200);
}
void look();
onUnmounted(() => { on = false; clearTimeout(timer); if (src.value) URL.revokeObjectURL(src.value); });

const put = (e: object) => void api(`/browser/${id}/input`, "POST", e).then(look, () => {});
const click = (e: MouseEvent) => {
  const i = e.currentTarget as HTMLElement, b = i.getBoundingClientRect();
  i.focus();
  put({ type: "click", x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height });
};
let wheeled = 0;
const wheel = (e: WheelEvent) => { if (Date.now() - wheeled > 150) wheeled = Date.now(), put({ type: "scroll", dy: e.deltaY * 3 }); };
const key = (e: KeyboardEvent) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.length === 1) e.preventDefault(), put({ type: "type", text: e.key });
  else if (KEYS.includes(e.key) && !(e.key === "Tab" && e.shiftKey)) e.preventDefault(), put({ type: "key", key: e.key });
};
const type = () => { if (text.value) put({ type: "type", text: text.value }); text.value = ""; };
</script>
<template>
  <aside class="det wide" aria-label="Browser">
    <div class="top"><span class="cut">Browser</span><button type="button" class="ib" aria-label="Close the browser view" @click="$emit('close')"><Icon n="x" /></button></div>
    <p class="mono cut px-4.5 pb-2 text-ink2" :title="url">{{ url }}</p>
    <p v-if="gone" class="note px-4.5">This tab is closed.</p>
    <p v-else-if="!src" class="note px-4.5">Loading the page.</p>
    <template v-else>
      <img class="shot" :src="src" alt="The page Gork has open" tabindex="0" draggable="false" @click="click" @wheel.passive="wheel" @keydown="key" />
      <form class="act p-4" @submit.prevent="type">
        <input v-model="text" class="in grow" placeholder="Type into the page" aria-label="Type into the page" autocomplete="off" />
        <button class="btn">Type</button><button type="button" class="btn" @click="put({ type: 'key', key: 'Enter' })">Enter</button>
      </form>
      <p class="note px-4.5 pb-4">Click, scroll and type here as if it were your own browser.</p>
    </template>
  </aside>
</template>
