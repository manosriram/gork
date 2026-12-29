<script setup lang="ts">
import { computed, ref } from "vue";
import type { Task } from "./types";
import Field from "./ui/Field.vue";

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
  <form class="grid max-w-xl gap-3 py-2" @submit.prevent="submit">
    <Field label="Name"><input v-model="title" class="in" required maxlength="200" /></Field>
    <Field :label="t.action === 'remind' ? 'What to remind you of' : 'What to do each time'"><textarea v-model="prompt" class="in" rows="4" required /></Field>
    <div class="flex flex-wrap gap-3">
      <template v-if="simple">
        <Field label="On"><select v-model="days"><option v-for="[v, l] in DAYS" :key="v" :value="v">{{ l }}</option></select></Field>
        <Field label="At"><input v-model="time" class="in" type="time" required /></Field>
      </template>
      <Field v-else-if="was" label="Schedule (minute hour day month weekday)" :hint="t.when"><input v-model="cron" class="in mono" required /></Field>
      <Field v-else label="When"><input v-model="once" class="in" type="datetime-local" /></Field>
    </div>
    <div class="flex gap-2"><button class="btn pri">Save</button><button type="button" class="btn" @click="$emit('close')">Cancel</button></div>
  </form>
</template>
