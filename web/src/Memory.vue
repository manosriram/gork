<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";
import { api } from "./api";
import { useLoad } from "./form";
import { attempt, toast } from "./store";
import Card from "./ui/Card.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import Sure from "./ui/Sure.vue";

type Fact = { id: number; text: string };
const FEW = 8, MAX = 500;
// Ways to begin, for when it's not clear what's worth telling.
const STARTS = [["Taste", "I like "], ["Food", "I don't eat "], ["Person", "My sister's name is "], ["Place", "I live in "], ["Routine", "On weekdays I "], ["Replies", "When you answer me, "]];

const { data: m, look } = useLoad<Fact[]>("/memory", true);
const text = ref(""), fixing = ref<Fact | null>(null), busy = ref(false), find = ref(""), all = ref(false), box = useTemplateRef("box");
const found = computed(() => [...(m.value ?? [])].reverse().filter((x) => x.text.toLowerCase().includes(find.value.trim().toLowerCase())));
const shown = computed(() => (all.value || find.value ? found.value : found.value.slice(0, FEW)));

const write = (t: string) => { text.value = t; void nextTick(() => { box.value!.focus(); box.value!.setSelectionRange(t.length, t.length); }); };
const fix = (x: Fact) => { fixing.value = x; write(x.text); };
const stop = () => { fixing.value = null; text.value = ""; };
const save = async () => {
  const said = text.value.trim(), old = fixing.value;
  if (!said || busy.value) return;
  busy.value = true;
  await attempt((async () => {
    const now = await api<Fact>("/memory", "POST", { text: said }), had = m.value?.some((x) => x.id === now.id);
    if (old && old.id !== now.id) await api(`/memory/${old.id}`, "DELETE");
    toast(old ? "Changed" : had ? "Gork already knows that" : "Gork will remember that");
    stop();
  })());
  look();
  busy.value = false;
};
const forget = async (x: Fact) => { if (await attempt(api(`/memory/${x.id}`, "DELETE"))) { if (fixing.value?.id === x.id) stop(); look(); } };
const key = (e: KeyboardEvent) => {
  if (e.isComposing) return;
  if (e.key === "Enter" && !e.shiftKey) e.preventDefault(), void save();
  else if (e.key === "Escape" && fixing.value) stop();
};
</script>
<template>
  <Card title="What Gork remembers" note="Every job knows these. Keep passwords and card numbers out of it.">
    <form class="tell" @submit.prevent="save">
      <label for="fact">{{ fixing ? "Change what it remembers" : "Tell Gork something to remember" }}</label>
      <div class="cmp">
        <textarea id="fact" ref="box" v-model="text" rows="3" :maxlength="MAX" placeholder="I'm vegetarian and allergic to peanuts, so check the ingredients before you order food" @keydown="key" />
        <div class="row">
          <span class="grow pl-1.5 text-[12.5px] text-ink3">{{ text.length > MAX - 100 ? `${MAX - text.length} characters left` : "One thing at a time works best" }}</span>
          <button v-if="fixing" type="button" class="btn s" @click="stop">Cancel</button>
          <button class="btn s pri" :disabled="!text.trim() || busy"><Spin v-if="busy" />{{ fixing ? "Save" : "Remember" }}</button>
        </div>
      </div>
      <div v-if="!fixing" class="tools"><span class="text-[13px] text-ink2">Start with</span><button v-for="[l, t] in STARTS" :key="l" type="button" class="tool" @click="write(t)">{{ l }}</button></div>
    </form>
    <div v-if="m && m.length > FEW" class="crow"><Icon n="search" class="text-ink3" /><input v-model="find" class="bare" type="search" :placeholder="`Search ${m.length} things`" aria-label="Search what Gork remembers" /></div>
    <p v-if="!m" class="crow text-ink2"><Spin />Loading</p>
    <p v-else-if="!m.length" class="crow text-ink2">Nothing yet. It also saves what you ask it to remember in a job.</p>
    <p v-else-if="!shown.length" class="crow text-ink2">Nothing matches.</p>
    <div v-for="x in shown" :key="x.id" class="crow fact" :class="{ on: fixing?.id === x.id }">
      <p class="grow min-w-0 wrap-anywhere">{{ x.text }}</p>
      <button type="button" class="ib" :aria-label="`Change: ${x.text}`" title="Change" @click="fix(x)"><Icon n="pen" /></button>
      <Sure class="ib" icon="trash" title="Forget" :aria-label="`Forget: ${x.text}`" ask="Forget it?" :run="() => forget(x)" />
    </div>
    <button v-if="!find && !all && found.length > FEW" type="button" class="crow link" @click="all = true">Show all {{ found.length }}</button>
  </Card>
</template>
