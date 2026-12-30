<script setup lang="ts">
import { computed } from "vue";
import type { Message } from "../types";
import Face from "../ui/Face.vue";
import { Md } from "../ui/md";
import { clock, utc, weave } from "../util";
import Done from "./Done.vue";
import Files from "./Files.vue";
import Handed from "./Handed.vue";
import Scheduled from "./Scheduled.vue";
import Steps from "./Steps.vue";
// A finished reply.
const p = defineProps<{ m: Message; canRetry?: boolean }>();
defineEmits<{ retry: [] }>();
const parts = computed(() => weave(p.m.content, p.m.shell ?? []));
</script>
<template>
  <div class="msg">
    <Face :size="36" />
    <div class="grow min-w-0">
      <div class="who"><b>Gork</b><time>{{ clock(utc(m.created_at)) }}</time></div>
      <Steps v-if="m.steps" :steps="m.steps" />
      <Handed v-for="d in m.delegations" :key="d.id" :d="d" :shown="m.content.includes(d.result)" />
      <template v-for="(x, i) in parts" :key="i"><Md v-if="'text' in x" :text="x.text" /><Done v-else :c="x.card" :can-retry="canRetry" @retry="$emit('retry')" /></template>
      <Scheduled v-for="t in m.tasks" :key="t.id" :t="t" />
      <Files v-if="m.files?.length" :files="m.files" />
      <p v-if="m.stopped && !m.shell?.some((c) => c.interrupted)" class="note">You stopped this.</p>
    </div>
  </div>
</template>
