<script setup lang="ts">
import { computed, type Component } from "vue";
import Brain from "./Brain.vue";
import Connections from "./Connections.vue";
import type { IconName } from "./icons";
import Memory from "./Memory.vue";
import { go, narrow } from "./route";
import { store } from "./store";
import { look, LOOKS } from "./theme";
import ThisDevice from "./ThisDevice.vue";
import Go from "./ui/Go.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";

// Laid out like Skills: a list, and one card for what's picked in it.
const p = defineProps<{ id: string }>();
const ready = computed(() => store.clis?.filter((c) => c.status === "healthy").length ?? 0), linked = computed(() => store.integrations?.filter((c) => c.id !== "brain" && c.status === "connected").length ?? 0);
const themeNote = computed(() => {
  const names = [...new Set((look.mode === "auto" ? (["light", "dark"] as const) : [look.mode]).map((k) => LOOKS[k].find(([id]) => id === look[k])![1]))];
  return `${names.join(" and ")} theme${names.length > 1 ? "s" : ""}`;
});
const parts = computed<{ id: string; name: string; icon: IconName; note: string; page: Component }[]>(() => [
  { id: "clis", name: "Agent CLIs", icon: "term", note: store.clis ? `${ready.value} of ${store.clis.length} ready` : "Checking", page: Brain },
  { id: "connections", name: "Connections", icon: "globe", note: store.integrations ? `${linked.value || "None"} connected` : "Checking", page: Connections },
  { id: "memory", name: "Memory", icon: "book", note: "What Gork remembers", page: Memory },
  { id: "device", name: "This device", icon: "eye", note: themeNote.value, page: ThisDevice },
]);
// On a phone the list is a page of its own; a wide window always has something open.
const shown = computed(() => parts.value.find((x) => x.id === p.id) ?? (narrow.value ? undefined : parts.value[0]));
</script>
<template>
  <Head title="Settings" />
  <div class="skw">
    <nav class="skl" :class="{ chosen: shown }" aria-label="Settings">
      <div v-for="x in parts" :key="x.id" class="ski" :class="{ on: shown?.id === x.id }">
        <Go :to="`/settings/${x.id}`" :aria-current="shown?.id === x.id ? 'page' : undefined"><Icon :n="x.icon" /><span class="grow min-w-0"><b>{{ x.name }}</b><small>{{ x.note }}</small></span></Go>
      </div>
    </nav>
    <div class="ske">
      <button v-if="shown" type="button" class="link back" @click="go('/settings')">All settings</button>
      <component :is="shown.page" v-if="shown" />
    </div>
  </div>
</template>
