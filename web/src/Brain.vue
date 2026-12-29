<script setup lang="ts">
import { computed } from "vue";
import { api } from "./api";
import CliRow from "./CliRow.vue";
import { attempt, load, setClis, store, toast } from "./store";
import type { Cli, Model } from "./types";
import { cliOf, plainModel } from "./ui";
import Act from "./ui/Act.vue";
import Spin from "./ui/Spin.vue";

// The agent CLIs, and which model new jobs use.
const checkAll = () => attempt(api<Cli[]>("/clis/health/check?force=1", "POST").then(setClis)).then(() => load.settings());
const groups = computed(() => {
  const by = new Map<string, Model[]>();
  for (const m of store.settings?.models ?? []) by.set(cliOf(m.id), [...(by.get(cliOf(m.id)) ?? []), m]);
  return [...by].map(([id, models]) => ({ id, name: store.clis?.find((c) => c.id === id)?.name ?? id, models }));
});
const put = async (body: object) => { const ok = await attempt(api("/settings", "PUT", body)); await load.settings(); if (ok) toast("Saved"); };
const model = computed({ get: () => store.settings?.model ?? "", set: (v) => void put({ model: v }) });
const vision = computed({ get: () => store.settings?.vision ?? "auto", set: (v) => void put({ vision: v }) });
</script>
<template>
  <section>
    <div class="sech"><h2>Agent CLIs</h2><p class="grow">Gork thinks with these, on your own subscriptions.</p><Act class="btn s" :run="checkAll">Check all</Act></div>
    <div class="list mb-0!">
      <p v-if="!store.clis" class="note flex items-center gap-2 p-4 m-0!"><Spin />Checking</p>
      <CliRow v-for="c in store.clis" :key="c.id" :c="c" />
    </div>
    <div class="dflt">
      <label for="df">New jobs run on</label>
      <select id="df" v-model="model">
        <option v-if="store.settings && !store.settings.models.some((m) => m.id === model)" :value="model">{{ model }}</option>
        <optgroup v-for="g in groups" :key="g.id" :label="g.name"><option v-for="m in g.models" :key="m.id" :value="m.id">{{ plainModel(m, m.id) }}</option></optgroup>
      </select>
    </div>
    <div class="dflt">
      <label for="vis">Pictures</label>
      <select id="vis" v-model="vision"><option value="auto">Send them if the model can see</option><option value="on">Always send them</option><option value="off">Never send them</option></select>
    </div>
  </section>
</template>
