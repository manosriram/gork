<script setup lang="ts">
import { computed } from "vue";
import { api } from "./api";
import CliRow from "./CliRow.vue";
import { attempt, load, setClis, store, toast } from "./store";
import type { Cli } from "./types";
import Act from "./ui/Act.vue";
import Card from "./ui/Card.vue";
import ModelSelect from "./ui/ModelSelect.vue";
import Row from "./ui/Row.vue";
import Spin from "./ui/Spin.vue";

// The agent CLIs, and which model new jobs use.
const checkAll = () => attempt(api<Cli[]>("/clis/health/check?force=1", "POST").then(setClis)).then(() => load.settings());
const put = async (body: object) => { const ok = await attempt(api("/settings", "PUT", body)); await load.settings(); if (ok) toast("Saved"); };
const model = computed({ get: () => store.settings?.model ?? "", set: (v) => void put({ model: v }) });
const vision = computed({ get: () => store.settings?.vision ?? "auto", set: (v) => void put({ vision: v }) });
</script>
<template>
  <Card title="Agent CLIs" note="Gork thinks with these, on your own subscriptions.">
    <template #do><Act class="btn s" :run="checkAll">Check all</Act></template>
    <p v-if="!store.clis" class="crow text-ink2"><Spin />Checking</p>
    <CliRow v-for="c in store.clis" :key="c.id" :c="c" />
    <Row label="New jobs run on" for="df"><ModelSelect id="df" v-model="model" /></Row>
    <Row label="Pictures" for="vis"><select id="vis" v-model="vision" class="w-full"><option value="auto">Send them if the model can see</option><option value="on">Always send them</option><option value="off">Never send them</option></select></Row>
  </Card>
</template>
