<script setup lang="ts">
import { computed, ref } from "vue";
import type { Task } from "./types";

// The same labels and columns as what it replaces.
const { t, save } = defineProps<{ t: Task; save: (body: object) => Promise<boolean> }>();
const emit = defineEmits<{ close: [] }>();
const DAYS = [["*", "Every day"], ["1-5", "Weekdays"], ["0,6", "Weekends"], ["1", "Mondays"], ["2", "Tuesdays"], ["3", "Wednesdays"], ["4", "Thursdays"], ["5", "Fridays"], ["6", "Saturdays"], ["0", "Sundays"]];

const title = ref(t.title), prompt = ref(t.prompt);
// Simple times ("at 7:30 on weekdays") get pickers; the rest is the schedule line itself. What it was when opened:
const was = t.cron, m = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(was ?? ""), simple = m && DAYS.some(([v]) => v === m[3]) ? m : null;
const time = ref(simple ? `${simple[2].padStart(2, "0")}:${simple[1].padStart(2, "0")}` : ""), days = ref(simple ? simple[3] : "*"), cron = ref(was ?? "");
const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const wasOnce = t.run_at ? local(t.run_at) : "", once = ref(wasOnce);
const next = computed(() => (simple ? `${Number(time.value.slice(3))} ${Number(time.value.slice(0, 2))} * * ${days.value}` : cron.value.trim()));
const submit = async () => {
  const when = was ? (next.value !== was ? { cron: next.value } : {}) : once.value && once.value !== wasOnce ? { at: once.value } : {};
  if (await save({ title: title.value, prompt: prompt.value, ...when })) emit("close");
};
</script>
<template>
  <form @submit.prevent="submit">
    <label for="r-name">Name</label><input id="r-name" v-model="title" class="in" required maxlength="200" />
    <label for="r-what">{{ t.action === "remind" ? "Reminds you" : "What it does" }}</label><textarea id="r-what" v-model="prompt" class="in" rows="3" required />
    <template v-if="simple">
      <label for="r-days">When</label>
      <div class="flex flex-wrap gap-2"><select id="r-days" v-model="days"><option v-for="[v, l] in DAYS" :key="v" :value="v">{{ l }}</option></select><input v-model="time" class="in w-auto!" type="time" aria-label="Time" required /></div>
    </template>
    <template v-else-if="was"><label for="r-cron">Schedule</label><div><input id="r-cron" v-model="cron" class="in mono" required /><span class="hint">Minute, hour, day, month, weekday. Now: {{ t.when }}</span></div></template>
    <template v-else><label for="r-once">When</label><input id="r-once" v-model="once" class="in w-auto! justify-self-start" type="datetime-local" /></template>
    <div class="act"><button class="btn s pri">Save</button><button type="button" class="btn s" @click="$emit('close')">Cancel</button></div>
  </form>
</template>
