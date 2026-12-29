<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { api } from "./api";
import type { IconName } from "./icons";
import RepeatEdit from "./RepeatEdit.vue";
import { go } from "./route";
import { attempt, load, store, toast } from "./store";
import type { RunMark, Task, TaskRun } from "./types";
import Act from "./ui/Act.vue";
import Go from "./ui/Go.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import Sure from "./ui/Sure.vue";
import Switch from "./ui/Switch.vue";
import { dayTime, runsNote } from "./util";

const p = defineProps<{ t: Task; open: boolean }>();
const BAR: Record<RunMark, string> = { done: "g", quiet: "q", partly: "a", failed: "r", running: "n" };
const bars = computed(() => [...Array<string>(Math.max(0, 10 - p.t.recent.length)).fill("n"), ...p.t.recent.map((r) => (r === "done" && p.t.condition ? "b" : BAR[r]))]);
const about = computed(() => (p.t.condition ? `Tells you when ${p.t.condition.replace(/^when /i, "")}` : p.t.prompt));
const when = computed(() => p.t.when.split(/ · (?=[^·]*$)/).join(", "));
const next = computed(() => (!p.t.enabled ? "Paused" : p.t.next_run_at ? `Next ${dayTime(new Date(p.t.next_run_at)).replace(/^(Today|Tomorrow)/, (x) => x.toLowerCase())}` : "Done"));
const bot = computed(() => store.bots?.find((b) => b.id === p.t.bot_id));

const runs = ref<TaskRun[] | null>(null), edit = ref(false);
watch([() => p.open, () => p.t.last?.id, () => p.t.last?.status], () => { if (p.open) void api<TaskRun[]>(`/tasks/${p.t.id}/runs`).then((r) => (runs.value = r), () => {}); }, { immediate: true });
const mark = (r: TaskRun): { n: IconName; class: string } =>
  r.status === "error" || r.outcome === "failed" ? { n: "x", class: "c-rose" } : r.outcome === "partly" ? { n: "warn", class: "c-amber" } : r.quiet ? { n: "minus", class: "text-ink3" } : { n: "check", class: "c-teal" };

const save = async (body: object) => { const ok = await attempt(api(`/tasks/${p.t.id}`, "PUT", body)); await load.tasks(); return ok; };
const run = async () => { if (await attempt(api(`/tasks/${p.t.id}/run`, "POST"))) toast(`${p.t.title} is running`); await load.tasks(); };
const remove = async () => { if (await attempt(api(`/tasks/${p.t.id}`, "DELETE"))) go("/repeats"), await load.tasks(); };
</script>
<template>
  <div :id="`repeat-${t.id}`" class="rep" :class="{ off: !t.enabled }">
    <div class="rrow">
      <Switch :on="!!t.enabled" :aria-label="`${t.title} on`" @set="save({ enabled: $event })" />
      <div class="min-w-0">
        <h3><button type="button" :aria-expanded="open" @click="go(open ? '/repeats' : `/repeats/${t.id}`, { replace: true })"><Icon n="chev" class="chev" :class="{ o: open }" /><span class="cut">{{ t.title }}</span></button></h3>
        <div class="desc cut">{{ about }}</div>
      </div>
      <div class="t"><b>{{ when }}</b><small>{{ next }}</small></div>
      <div class="rb">
        <div class="runs" role="img" :aria-label="runsNote(t)"><i v-for="(b, i) in bars" :key="i" :class="b" /></div>
        <div class="runsum">{{ runsNote(t) }}</div>
      </div>
      <div class="go"><Act class="btn s" :disabled="t.running" :run="run">{{ t.running ? "Running" : "Run now" }}</Act></div>
    </div>
    <div v-if="open" class="hist">
      <RepeatEdit v-if="edit" :t="t" :save="save" @close="edit = false" />
      <template v-else>
        <p class="full"><b v-if="t.condition">{{ `${t.condition}. ` }}</b>{{ t.prompt }}</p>
        <p v-if="bot && !bot.is_master" class="text-ink2 mb-1">Done by <span class="at">@{{ bot.name }}</span></p>
        <div v-for="r in runs" :key="r.id">
          <span v-if="r.status === 'running'" class="c-teal"><Spin /></span><Icon v-else v-bind="mark(r)" />
          <span class="w">{{ dayTime(new Date(r.started_at)) }}</span><span class="grow min-w-0 wrap-anywhere">{{ r.summary.split("\n")[0] || (r.status === "running" ? "Running now" : "Nothing to say") }}</span><Go v-if="r.conversation_id" class="link" :to="`/job/${r.conversation_id}`">Open</Go>
        </div>
        <p v-if="runs && !runs.length" class="note">It hasn't run yet.</p>
        <div class="act mt-2">
          <button type="button" class="btn s" @click="edit = true"><Icon n="pen" />Edit</button>
          <Sure class="btn s" icon="trash" ask="Delete it?" :run="remove">Delete</Sure>
        </div>
      </template>
    </div>
  </div>
</template>
