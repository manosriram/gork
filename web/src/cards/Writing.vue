<script setup lang="ts">
import { computed } from "vue";
import type { Live } from "../chats";
import type { Approval } from "../types";
import Face from "../ui/Face.vue";
import { Md } from "../ui/md";
import Spin from "../ui/Spin.vue";
import { weave } from "../util";
import Ask from "./Ask.vue";
import Done from "./Done.vue";
import Handed from "./Handed.vue";
import Scheduled from "./Scheduled.vue";
import Steps from "./Steps.vue";
// The reply being written, with what it waits for.
const p = defineProps<{ l: Live; asks: Approval[] }>();
defineEmits<{ browser: [id: number] }>();
const quiet = computed(() => !p.l.text && !p.l.steps.length && !p.l.handed.length && !p.asks.length);
const parts = computed(() => weave(p.l.text, p.l.shell.filter((c) => c.status !== "pending"))); // what waits shows as its question, below
</script>
<template>
  <div class="msg" aria-live="polite" aria-busy="true">
    <Face :size="36" :mood="asks.length ? 'waiting' : 'working'" />
    <div class="grow min-w-0">
      <div class="who"><b>Gork</b></div>
      <p v-if="quiet" class="flex items-center gap-2 text-ink2"><span class="c-teal"><Spin /></span>Thinking</p>
      <Steps :steps="l.steps" live :waiting="asks.length > 0" />
      <Handed v-for="d in l.handed" :key="d.id" :d="d" :working="d.status === 'working'" :shown="!!d.result && l.text.includes(d.result)" />
      <template v-for="(x, i) in parts" :key="i"><Md v-if="'text' in x" :text="x.text" /><Done v-else :c="x.card" /></template>
      <Scheduled v-for="t in l.tasks" :key="t.id" :t="t" />
      <Ask v-for="a in asks" :key="a.id" :a="a" @browser="$emit('browser', $event)" />
    </div>
  </div>
</template>
