<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";
import { api } from "./api";
import { iconOf } from "./icons";
import { store, toast } from "./store";
import type { Bot, Draft, FileRef } from "./types";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import { about, atWord } from "./util";

// The box a job is written in: @skills, files, and Enter to send. `send` resolves true when it's off, and the box empties.
const p = defineProps<{
  where: "home" | "job" | "repeat"; placeholder: string; start?: string; send: (d: Draft) => Promise<boolean>; busy?: boolean;
  incognito?: boolean; // in a job: the job's own, not a choice
}>();
defineEmits<{ stop: [] }>();
type Up = { key: number; name: string; ref?: FileRef };

const text = ref(""), files = ref<Up[]>([]), secret = ref(false), sending = ref(false), drop = ref(false);
const at = ref<{ from: number; word: string } | null>(null), hot = ref(0);
const box = useTemplateRef("box"), pick = useTemplateRef("pick");
const fine = matchMedia("(pointer:fine)").matches;

let cursor: number | null = null; // where it goes once the new text is in the box
const settle = () => {
  const b = box.value!;
  if (cursor !== null) b.focus(), b.setSelectionRange(cursor, cursor), (cursor = null);
  b.style.height = "auto";
  b.style.height = `${Math.min(b.scrollHeight, 240)}px`;
};
const write = (t: string, i = t.length) => {
  cursor = i;
  if (t === text.value) settle();
  else text.value = t;
};
watch(text, settle, { flush: "post" });
onMounted(() => { if (fine) box.value!.focus(); if (p.start) write(p.start); else settle(); });
defineExpose({ write });

const list = computed(() => (at.value ? (store.bots ?? []).filter((b) => !b.is_master && b.enabled && b.name.toLowerCase().includes(at.value!.word)) : []));
const choose = (b: Bot) => {
  const { from, word } = at.value!;
  write(`${text.value.slice(0, from)}@${b.name} ${text.value.slice(from + 1 + word.length).trimStart()}`, from + b.name.length + 2);
  at.value = null;
};
const mention = () => {
  const i = box.value!.selectionStart, before = text.value.slice(0, i), gap = i && !/\s$/.test(before) ? " " : "";
  write(`${before}${gap}@${text.value.slice(i)}`, i + gap.length + 1);
  at.value = { from: i + gap.length, word: "" };
  hot.value = 0;
};
const typed = (e: Event) => {
  const b = e.target as HTMLTextAreaElement;
  text.value = b.value, at.value = atWord(b.value, b.selectionStart), hot.value = 0;
};

let keys = 0;
const without = (key: number) => void (files.value = files.value.filter((x) => x.key !== key));
const add = (picked: Iterable<File> | null | undefined) => {
  for (const f of [...(picked ?? [])].slice(0, 10)) {
    if (f.size > 20 * 1024 * 1024) { toast(`${f.name} is over 20 MB`, { bad: true }); continue; }
    const key = ++keys, name = f.name || "picture.png", form = new FormData();
    files.value.push({ key, name });
    form.set("file", f, name);
    api<FileRef>("/files", "POST", form).then(
      (r) => { const x = files.value.find((y) => y.key === key); if (x) x.ref = r; },
      (e: Error) => (without(key), toast(e.message, { bad: true })),
    );
  }
};
const picked = (e: Event) => { const i = e.target as HTMLInputElement; add(i.files); i.value = ""; };
const pasted = (e: ClipboardEvent) => { if (e.clipboardData?.files.length) e.preventDefault(), add(e.clipboardData.files); };
const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(), (drop.value = true); };

const ready = computed(() => (!!text.value.trim() || files.value.length > 0) && files.value.every((f) => f.ref) && !sending.value);
const submit = async () => {
  if (!ready.value) return;
  sending.value = true;
  const ok = await p.send({ content: text.value.trim(), files: files.value.map((f) => ({ ...f.ref! })), incognito: secret.value }).finally(() => (sending.value = false));
  if (ok) (text.value = ""), (files.value = []), (at.value = null);
  box.value?.focus();
};
const key = (e: KeyboardEvent) => {
  if (e.isComposing) return;
  const n = list.value.length;
  if (at.value && n) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") return e.preventDefault(), void (hot.value = (hot.value + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    if (e.key === "Enter" || e.key === "Tab") return e.preventDefault(), choose(list.value[hot.value]);
  }
  if (e.key === "Escape" && at.value) e.preventDefault(), (at.value = null); // only the list closes, not a window around it
  else if (e.key === "Enter" && !e.shiftKey && fine) e.preventDefault(), void submit(); // on a phone, Enter is a new line
};
</script>
<template>
  <form class="cmp" :class="{ inc: incognito || secret, drop }" @submit.prevent="submit" @dragover="over" @dragleave="drop = false" @drop.prevent="(drop = false), add($event.dataTransfer?.files)">
    <textarea
      ref="box" :rows="where === 'job' ? 1 : 3" :placeholder="placeholder" aria-label="Message Gork" :value="text" maxlength="20000"
      role="combobox" :aria-expanded="list.length > 0" aria-controls="skills-list" aria-autocomplete="list" :aria-activedescendant="list[hot] ? `pick-${list[hot].id}` : undefined"
      @input="typed" @blur="at = null" @paste="pasted" @keydown="key"
    />
    <div v-if="files.length" class="files">
      <span v-for="f in files" :key="f.key"><Icon v-if="f.ref" n="clip" /><Spin v-else /><span class="cut max-w-48">{{ f.name }}</span><button type="button" :aria-label="`Remove ${f.name}`" @click="without(f.key)"><Icon n="x" /></button></span>
    </div>
    <div class="row">
      <button type="button" class="tb" @mousedown.prevent @click="mention"><Icon n="at" /><span class="tx">Skill</span></button>
      <button type="button" class="tb" aria-label="Attach files" @click="pick!.click()"><Icon n="clip" /><span class="tx">Attach</span></button>
      <input ref="pick" type="file" multiple hidden @change="picked" />
      <button v-if="where === 'home'" type="button" class="tb" :aria-pressed="secret" aria-label="Incognito" @click="secret = !secret"><Icon n="ghost" /><span class="tx">Incognito</span></button>
      <!-- In the toolbar, which is there anyway: turning incognito on moves nothing. -->
      <span class="grow cut incnote" role="status"><template v-if="incognito || secret">Erased when you leave it, and nothing is remembered</template></span>
      <button v-if="busy && !text.trim() && !files.length" type="button" class="send halt" aria-label="Stop" title="Stop" @click="$emit('stop')"><Icon n="stop" /></button>
      <button v-else class="send" aria-label="Send" :disabled="!ready"><Spin v-if="sending" /><Icon v-else n="send" /></button>
    </div>
    <div v-if="list.length" id="skills-list" class="pick" :class="where === 'home' ? 'below' : 'above'" role="listbox" aria-label="Skills" @mousedown.prevent>
      <button v-for="(b, i) in list" :id="`pick-${b.id}`" :key="b.id" type="button" role="option" :aria-selected="i === hot" :class="{ hot: i === hot }" @mousedown="choose(b)" @mouseenter="hot = i">
        <Icon :n="iconOf(b)" /><span class="grow cut"><b>{{ b.name }}</b><small class="cut">{{ about(b) }}</small></span>
      </button>
    </div>
  </form>
</template>
