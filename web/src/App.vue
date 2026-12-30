<script setup lang="ts">
import { computed, onMounted, onUnmounted, watchEffect, type ComponentPublicInstance } from "vue";
import Home from "./Home.vue";
import JobPage from "./JobPage.vue";
import Repeats from "./Repeats.vue";
import Settings from "./Settings.vue";
import Sidebar from "./Sidebar.vue";
import Skills from "./Skills.vue";
import { go, navOpen, path } from "./route";
import { closeToast, connect, store } from "./store";
import Icon from "./ui/Icon.vue";

const TITLES: Record<string, string> = { repeats: "Repeats", skills: "Skills", settings: "Settings" };
const page = computed(() => path.value.split("/")[1] ?? ""), arg = computed(() => path.value.split("/")[2] ?? "");
const job = computed(() => (page.value === "job" ? Number(arg.value) || 0 : 0));
watchEffect(() => {
  const title = job.value ? store.jobs?.find((j) => j.id === job.value)?.title : TITLES[page.value], needs = store.approvals.length;
  document.title = `${needs ? `(${needs}) ` : ""}${title ? `${title} · ` : ""}Gork`;
});

// In the browser's top layer, so it also shows over an open dialog.
const raise = (el: Element | ComponentPublicInstance | null) => { const t = el as HTMLElement | null; if (t && !t.matches(":popover-open")) t.showPopover?.(); };
const open = (e: Event) => go(`/job/${(e as CustomEvent<number>).detail}`);
const esc = (e: KeyboardEvent) => { if (e.key === "Escape") navOpen.value = false; };
let leave = () => {};
onMounted(() => { leave = connect(); addEventListener("gork:open", open); addEventListener("keydown", esc); });
onUnmounted(() => { leave(); removeEventListener("gork:open", open); removeEventListener("keydown", esc); });
</script>
<template>
  <div class="app" :class="{ navopen: navOpen }">
    <Sidebar />
    <div class="scrim" @click="navOpen = false" />
    <main class="main">
      <JobPage v-if="job" :id="job" :key="job" />
      <Repeats v-else-if="page === 'repeats'" :open="Number(arg) || 0" :making="arg === 'new'" />
      <Skills v-else-if="page === 'skills'" :id="decodeURIComponent(arg)" />
      <Settings v-else-if="page === 'settings'" :id="arg" />
      <Home v-else />
    </main>
    <div v-if="store.toast" :key="store.toast.n" :ref="raise" popover="manual" class="toast" :class="{ bad: store.toast.bad }" :role="store.toast.bad ? 'alert' : 'status'">
      <span class="grow">{{ store.toast.text }}</span>
      <button v-if="store.toast.job" type="button" @click="go(`/job/${store.toast.job}`), closeToast()">Open</button>
      <button type="button" aria-label="Close" @click="closeToast"><Icon n="x" /></button>
    </div>
  </div>
</template>
