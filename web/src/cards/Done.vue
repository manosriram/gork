<script setup lang="ts">
import { renderSVG } from "uqr";
import { computed, ref } from "vue";
import type { IconName } from "../icons";
import type { ShellCard } from "../types";
import Icon from "../ui/Icon.vue";
import Spin from "../ui/Spin.vue";
import { askParts } from "../util";
import Rows from "./Rows.vue";
// What came of a command, a mail, a payment…: one line that opens into the details.
const p = defineProps<{ c: ShellCard; canRetry?: boolean }>();
defineEmits<{ retry: [] }>();
const KIND: Record<string, IconName> = { email: "mail", calendar: "calendar", browser: "globe", handoff: "globe", phone: "phone", payment: "card", bots: "spark", skill: "spark", question: "at", files: "folder" };

const open = ref(false), ask = computed(() => askParts(p.c));
const payUrl = computed(() => (p.c.status === "running" ? p.c.pay_url : undefined));
const qr = computed(() => payUrl.value && `data:image/svg+xml,${encodeURIComponent(renderSVG(payUrl.value, { border: 2 }))}`);
const end = computed(() => {
  const c = p.c, question = c.kind === "question";
  if (c.status === "denied") return ["rose", question ? "Skipped" : "You said no"];
  if (c.status === "stopped") return ["mute", "Stopped"];
  if (c.status === "running") return ["teal", "Running"];
  if (c.status === "done" && c.exit_code) return ["rose", `Failed (${c.exit_code})`];
  return ["teal", question ? "Answered" : "Done"];
});
</script>
<template>
  <div v-if="c.interrupted" class="ask denied">
    <div class="hd"><Icon n="warn" />Interrupted</div>
    <h2>{{ ask.title }}</h2>
    <Rows :rows="ask.rows" :rest="ask.rest" :code="!c.kind" />
    <div class="res">Gork restarted before you answered, so this didn't happen.</div>
    <div v-if="canRetry" class="act"><button type="button" class="btn" @click="$emit('retry')"><Icon n="repeat" />Try again</button></div>
  </div>
  <div v-else class="steps">
    <button type="button" :aria-expanded="open" @click="open = !open">
      <Icon n="chev" class="chev" /><Icon :n="c.kind ? KIND[c.kind] ?? 'spark' : 'term'" class="text-ink2" />
      <span class="grow cut">{{ ask.title }}</span>
      <span class="st" :class="end[0]"><Spin v-if="c.status === 'running'" />{{ end[1] }}</span>
    </button>
    <div v-if="qr" class="qr"><img :src="qr" alt="UPI payment code" width="196" height="196" /><p>Scan it with any UPI app. <a class="link" :href="payUrl">Open it on this phone</a></p></div>
    <div v-if="open" class="inside"><Rows :rows="ask.rows" :rest="ask.rest" :code="!c.kind" /><pre v-if="c.output" class="code">{{ c.output }}</pre></div>
  </div>
</template>
