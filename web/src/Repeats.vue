<script setup lang="ts">
import { computed, watch } from "vue";
import Repeat from "./Repeat.vue";
import RepeatNew from "./RepeatNew.vue";
import { go, path } from "./route";
import { store } from "./store";
import Card from "./ui/Card.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";

const p = defineProps<{ open: number; making: boolean }>();
const LEGEND = [["g", "Ran fine"], ["q", "Checked, nothing new"], ["b", "Told you"], ["a", "Not finished"], ["r", "Failed"]];
const lists = computed(() => [
  { name: "On a schedule", note: "Runs and reports back every time.", tasks: store.tasks?.filter((t) => !t.condition) ?? [] },
  { name: "Watching quietly", note: "Checks in the background and only speaks up when something changes.", tasks: store.tasks?.filter((t) => t.condition) ?? [] },
].filter((l) => l.tasks.length));
const made = () => { if (path.value === "/repeats/new") go("/repeats", { replace: true }); }; // sent: the job's page is already open
watch([() => p.open, () => !store.tasks], () => document.getElementById(`repeat-${p.open}`)?.scrollIntoView({ block: "nearest" }), { immediate: true, flush: "post" });
</script>
<template>
  <Head title="Repeats"><span class="grow" /><button type="button" class="btn pri" @click="go('/repeats/new')"><Icon n="plus" />New repeat</button></Head>
  <div class="scroll"><div class="page">
    <Card v-if="store.tasks && !store.tasks.length" title="Nothing repeats yet" note="A morning brief, a reminder, or a quiet check that only speaks up when something changes."><template #do><button type="button" class="btn s" @click="go('/repeats/new')">Set one up</button></template></Card>
    <Card v-for="l in lists" :key="l.name" :title="l.name" :note="l.note"><Repeat v-for="t in l.tasks" :key="t.id" :t="t" :open="t.id === open" /></Card>
    <div v-if="lists.length" class="legend"><span v-for="[c, l] in LEGEND" :key="c"><span class="runs"><i :class="c" /></span>{{ l }}</span></div>
  </div></div>
  <RepeatNew v-if="making" @close="made" />
</template>
