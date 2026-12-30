<script setup lang="ts">
import { computed } from "vue";
import { load, store } from "../store";
import type { Model } from "../types";
import { cliOf, cliState, plainModel } from "../ui";
// Every model, under the CLI that runs it. `dflt` adds a first choice for "whatever new jobs use".
const model = defineModel<string | null>({ required: true });
const p = defineProps<{ id: string; dflt?: boolean }>();
const models = computed(() => store.settings?.models ?? []);
void load.settings(); // the CLIs get new models while a page stays open
const groups = computed(() => {
  const by = new Map<string, Model[]>();
  for (const m of models.value) by.set(cliOf(m.id), [...(by.get(cliOf(m.id)) ?? []), m]);
  return [...by].map(([id, list]) => {
    const c = store.clis?.find((x) => x.id === id);
    return { id, list, name: `${c?.name ?? id}${c && c.status !== "healthy" ? ` (${cliState(c)[1].toLowerCase()})` : ""}` };
  });
});
const used = computed(() => store.settings?.model ?? ""), name = (id: string) => plainModel(models.value.find((m) => m.id === id), id);
const known = computed(() => !model.value || models.value.some((m) => m.id === model.value));
</script>
<template>
  <select :id="id" v-model="model" class="w-full">
    <option v-if="p.dflt" :value="null">Same as new jobs{{ used ? ` (${name(used)})` : "" }}</option>
    <option v-if="!known" :value="model">{{ name(model!) }}</option>
    <optgroup v-for="g in groups" :key="g.id" :label="g.name"><option v-for="m in g.list" :key="m.id" :value="m.id">{{ plainModel(m, m.id) }}</option></optgroup>
  </select>
</template>
