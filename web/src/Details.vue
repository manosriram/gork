<script setup lang="ts">
import { computed } from "vue";
import Files from "./cards/Files.vue";
import StepMark from "./cards/StepMark.vue";
import { secret, type Chat } from "./chats";
import { store } from "./store";
import type { Approval } from "./types";
import { cliOf, cliState } from "./ui";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import State from "./ui/State.vue";
import { askParts, stepState } from "./util";

// Beside a job: what waits, the plan, the steps, the files, and what it runs on.
const p = defineProps<{ chat: Chat; asks: Approval[]; botId: string }>();
defineEmits<{ close: [] }>();
const ACTING: Record<string, string> = { ask: "Asks first", balanced: "Asks before anything big", auto: "Just does it" };

const from = computed(() => p.chat.live ?? p.chat.messages?.findLast((m) => m.role === "assistant"));
const steps = computed(() => from.value?.steps ?? []), plan = computed(() => from.value?.plan ?? []);
const waiting = computed(() => p.asks.map((a) => ({ id: a.id, ...askParts(a) })));
const files = computed(() => (p.chat.messages ?? []).flatMap((m) => m.files ?? []).slice(-12));
const bot = computed(() => store.bots?.find((b) => b.id === p.botId) ?? store.bots?.find((b) => b.is_master));
const model = computed(() => (secret.has(p.chat.info?.id ?? 0) ? "grok-4.7" : bot.value?.model ?? store.settings?.model ?? ""));
const modelName = computed(() => store.settings?.models.find((m) => m.id === model.value)?.name ?? (model.value.replace(/^[\w-]+:/, "") || "–"));
const cli = computed(() => (model.value ? store.clis?.find((c) => c.id === cliOf(model.value)) : undefined));
</script>
<template>
  <aside class="det" aria-label="Details">
    <div class="top">Details<button type="button" class="ib" aria-label="Close details" @click="$emit('close')"><Icon n="x" /></button></div>
    <div class="scroll">
      <section v-if="waiting.length"><h3>Waiting for you</h3><div v-for="a in waiting" :key="a.id" class="pend"><b>{{ a.title }}</b><small class="cut">{{ a.rows[0]?.[1] ?? a.rest }}</small></div></section>
      <section v-if="plan.length">
        <h3>Plan</h3>
        <ul class="tl"><li v-for="(x, i) in plan" :key="i"><span v-if="x.status === 'doing'" class="c-teal"><Spin /></span><Icon v-else :n="x.status === 'done' ? 'check' : 'minus'" :class="x.status === 'done' ? 'c-teal' : 'text-ink3'" /><span>{{ x.title }}</span></li></ul>
      </section>
      <section>
        <h3>Steps</h3>
        <ul v-if="steps.length" class="tl"><li v-for="(s, i) in steps" :key="s.id"><StepMark :status="stepState(s, i === steps.length - 1, !!chat.live, asks.length > 0)" /><span class="min-w-0">{{ s.label }}<span v-if="s.detail" class="d">{{ s.detail }}</span></span></li></ul>
        <p v-else class="text-ink2 text-[13px]">{{ chat.live ? "Nothing yet." : "The last reply used no tools." }}</p>
      </section>
      <section v-if="files.length"><h3>Files</h3><Files :files="files" /></section>
      <section>
        <h3>Runs on</h3>
        <div class="kv"><span>CLI</span><span>{{ cli ? cli.name : "–" }}</span></div>
        <div class="kv"><span>Model</span><span class="cut">{{ modelName }}</span></div>
        <div v-if="cli" class="kv"><span>Health</span><State :tone="cliState(cli)[0]">{{ cliState(cli)[1] }}</State></div>
        <div v-if="bot" class="kv"><span>Before acting</span><span>{{ bot.auto_mode ? "Never asks" : ACTING[bot.autonomy] }}</span></div>
      </section>
      <slot />
    </div>
  </aside>
</template>
