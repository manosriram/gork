<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { api } from "./api";
import type { IconName } from "./icons";
import { path } from "./route";
import { jobLimit, moreJobs, store } from "./store";
import type { Job } from "./types";
import Face from "./ui/Face.vue";
import { vFocus } from "./ui/focus";
import Go from "./ui/Go.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import { groupJobs } from "./util";

const PAGES: [string, IconName, string][] = [["/", "plus", "New job"], ["/repeats", "repeat", "Repeats"], ["/skills", "spark", "Skills"]];

const q = ref<string | null>(null), found = ref<Job[] | null>(null), all = ref(false);
watch(() => q.value?.trim() ?? "", (words, _, cleanup) => {
  if (!words) return void (found.value = null);
  let on = true;
  const t = setTimeout(() => void api<Job[]>(`/conversations?limit=50&q=${encodeURIComponent(words)}`).then((r) => { if (on) found.value = r; }, () => {}), 200);
  cleanup(() => { on = false; clearTimeout(t); });
});

const groups = computed(() => (found.value ? [{ name: found.value.length ? "Found" : "Nothing found", jobs: found.value }] : groupJobs(store.jobs ?? [])).map((g) => {
  const earlier = g.name === "Earlier", cut = earlier && !all.value;
  return { name: g.name, cut, all: g.jobs.length, jobs: cut ? g.jobs.slice(0, 15) : g.jobs, more: earlier && (cut ? g.jobs.length > 15 : (store.jobs?.length ?? 0) >= jobLimit()) };
}));
// Groups the user folded away, remembered on this device. What a search found always shows.
const KEY = "folded-jobs";
const folded = ref<string[]>([]);
try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); if (Array.isArray(v)) folded.value = v; } catch {}
const shut = (name: string) => !found.value && folded.value.includes(name);
const fold = (name: string) => {
  folded.value = shut(name) ? folded.value.filter((x) => x !== name) : [...folded.value, name];
  try { localStorage.setItem(KEY, JSON.stringify(folded.value)); } catch {}
};
const tag = (j: Job) => {
  const a = store.approvals.find((x) => x.conversation_id === j.id || j.helpers.some((h) => h.id === x.conversation_id));
  return a?.kind === "question" ? "Answer" : a?.kind === "handoff" ? "Your turn" : "Approve";
};
const mood = computed(() => (store.jobs?.some((j) => j.state === "waiting") ? "waiting" : store.jobs?.some((j) => j.state === "working") ? "working" : "idle"));
const ok = computed(() => store.clis?.filter((c) => c.status === "healthy").length ?? 0);
const at = (to: string) => (path.value === to || (to !== "/" && path.value.startsWith(to)) ? "page" : undefined);
</script>
<template>
  <aside class="side" aria-label="Jobs">
    <div class="ws">
      <Face :size="30" :mood="mood" />
      <div class="cut grow"><b>Gork</b><span v-if="store.host"> · {{ store.host }}</span></div>
      <button type="button" class="sib" :aria-label="q === null ? 'Search jobs' : 'Close search'" @click="q = q === null ? '' : null"><Icon :n="q === null ? 'search' : 'x'" /></button>
    </div>
    <nav class="nav" aria-label="Pages and jobs">
      <input v-if="q !== null" v-model="q" v-focus class="find" type="search" placeholder="Search jobs" aria-label="Search jobs" @keydown.esc="q = null" />
      <template v-else>
        <Go v-for="[to, icon, name] in PAGES" :key="to" :to="to" :aria-current="at(to)"><span class="glyph"><Icon :n="icon" /></span>{{ name }}</Go>
      </template>
      <section v-for="g in groups" :key="g.name">
        <h3>
          <template v-if="found">{{ g.name }}</template>
          <button v-else type="button" class="fold" :aria-expanded="!shut(g.name)" @click="fold(g.name)">{{ g.name }}<Icon n="chev" class="chev" /><span v-if="shut(g.name)" class="n" :class="{ tag: g.name === 'Needs you' }">{{ g.all }}</span></button>
        </h3>
        <template v-if="!shut(g.name)">
        <Go v-for="j in g.jobs" :key="j.id" :to="`/job/${j.id}`" :class="{ needs: j.state === 'waiting' }" :aria-current="path === `/job/${j.id}` ? 'page' : undefined" :title="j.note ? `${j.title}\n${j.note}` : j.title">
          <span v-if="j.state === 'waiting'" class="glyph g-amber"><span class="dot" aria-hidden="true" /></span>
          <span v-else-if="j.state === 'working'" class="glyph g-teal"><Spin /></span>
          <span v-else class="glyph" :class="{ 'g-rose': j.state === 'failed' }"><Icon :n="j.state === 'failed' ? 'x' : 'check'" /></span>
          <span class="grow cut">{{ j.title }}</span>
          <span v-if="j.state === 'waiting'" class="tag">{{ tag(j) }}</span>
        </Go>
        <button v-if="g.more" type="button" @click="g.cut ? (all = true) : moreJobs()"><span class="glyph"><Icon n="more" /></span>Show more</button>
        </template>
      </section>
    </nav>
    <div class="foot">
      <Go to="/settings" :aria-current="at('/settings')">
        <span class="glyph"><Icon n="gear" /></span><span class="grow">Settings</span>
        <span class="health"><span class="dot" :class="store.online ? (ok ? 'g-teal' : 'g-amber') : store.online === null ? '' : 'g-rose'" aria-hidden="true" />{{ store.online === false ? "Reconnecting" : store.online === null || !store.clis ? "Connecting" : `${ok} of ${store.clis.length} CLIs` }}</span>
      </Go>
    </div>
  </aside>
</template>
