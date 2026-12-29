<script setup lang="ts">
import { computed, watch } from "vue";
import Repeat from "./Repeat.vue";
import { go } from "./route";
import { store } from "./store";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";

const p = defineProps<{ open: number }>();
const LEGEND = [["g", "Ran fine"], ["q", "Checked, nothing new"], ["b", "Told you"], ["a", "Not finished"], ["r", "Failed"]];
const lists = computed(() => [
  { name: "On a schedule", note: "Runs and reports back every time.", tasks: store.tasks?.filter((t) => !t.condition) ?? [] },
  { name: "Watching quietly", note: "Checks in the background and only speaks up when something changes.", tasks: store.tasks?.filter((t) => t.condition) ?? [] },
].filter((l) => l.tasks.length));
watch([() => p.open, () => !store.tasks], () => document.getElementById(`repeat-${p.open}`)?.scrollIntoView({ block: "nearest" }), { immediate: true, flush: "post" });
</script>
<template>
  <Head title="Repeats"><span class="grow" /><button type="button" class="btn pri" @click="go('/', { text: 'Every morning at 8, ' })"><Icon n="plus" />New repeat</button></Head>
  <div class="scroll"><div class="page">
    <p v-if="store.tasks && !store.tasks.length" class="note">Nothing repeats yet. Tell Gork what to do and how often, like "every morning at 8, tell me what's on today" or "tell me when the disk goes over 85%".</p>
    <template v-for="l in lists" :key="l.name">
      <div class="sech"><h2>{{ l.name }}</h2><p>{{ l.note }}</p></div>
      <div class="list"><Repeat v-for="t in l.tasks" :key="t.id" :t="t" :open="t.id === open" /></div>
    </template>
    <div v-if="lists.length" class="legend"><span v-for="[c, l] in LEGEND" :key="c"><span class="runs"><i :class="c" /></span>{{ l }}</span></div>
  </div></div>
</template>
