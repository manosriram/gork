<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue";
import Composer from "./Composer.vue";
import { startJob } from "./jobs";
import type { Draft } from "./types";
import Icon from "./ui/Icon.vue";
import { repeatAsk, type RepeatKind } from "./util";

// Gork's own message box in a window of its own, with labels for the three things a repeat needs.
const emit = defineEmits<{ close: [] }>();
type Kind = { id: RepeatKind; name: string; note: string; label: string; hint: string; like: string[] };
const KINDS: Kind[] = [
  { id: "run", name: "Do a job", note: "Runs on time and reports back every time.", label: "What should Gork do each time?", hint: "Tell me today's calendar, the weather and anything urgent in my mail", like: ["Tell me what's on today", "Sum up my unread mail", "Check last night's backups"] },
  { id: "watch", name: "Watch quietly", note: "Checks in the background and only speaks up when it happens.", label: "What should Gork tell you about?", hint: "A disk goes over 85%", like: ["A disk goes over 85%", "A mail from my bank arrives", "A service goes down"] },
  { id: "remind", name: "Remind me", note: "Sends you a reminder, nothing else.", label: "What should Gork remind you of?", hint: "Take out the bins", like: ["Take out the bins", "Pay the rent", "Water the plants"] },
];
const DAYS = [["every day", "Every day"], ["on weekdays", "Weekdays"], ["at weekends", "Weekends"], ...["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((d) => [`every ${d}`, `${d}s`]), ["on the 1st of every month", "1st of the month"]];
const GAPS = [["every 15 minutes", "Every 15 minutes"], ["every hour", "Every hour"], ["every 6 hours", "Every 6 hours"], ["every day", "Once a day"]];

const kind = ref(KINDS[0]), days = ref(DAYS[0][0]), gap = ref(GAPS[1][0]), time = ref("08:00"), own = "";
const often = computed({ get: () => (kind.value.id === "watch" ? gap.value : days.value), set: (v) => void ((kind.value.id === "watch" ? gap : days).value = v) });
const timed = computed(() => kind.value.id !== "watch" && often.value !== own);
const send = (d: Draft) => startJob({ ...d, content: repeatAsk(kind.value.id, timed.value ? `${often.value} at ${time.value || "08:00"}` : often.value, d.content) });

const win = useTemplateRef("win"), box = useTemplateRef("box");
onMounted(() => { win.value!.showModal(); if (matchMedia("(pointer:fine)").matches) box.value!.write(""); }); // on a phone the keyboard would hide the first two parts
</script>
<template>
  <dialog ref="win" class="win" aria-labelledby="rn" @close="emit('close')">
    <header class="cardh"><div class="grow"><h2 id="rn">New repeat</h2><p>Fill in the three parts. Gork sets it up and shows you what it made.</p></div><button type="button" class="ib" aria-label="Close" @click="win!.close()"><Icon n="x" /></button></header>
    <div class="winb">
      <div>
        <span id="rn-kind" class="lab">What kind?</span>
        <div class="seg" role="radiogroup" aria-labelledby="rn-kind"><button v-for="k in KINDS" :key="k.id" type="button" role="radio" :aria-checked="kind.id === k.id" @click="kind = k">{{ k.name }}</button></div>
        <span class="hint">{{ kind.note }}</span>
      </div>
      <div>
        <label class="lab" for="rn-often">{{ kind.id === "watch" ? "How often should it check?" : "When?" }}</label>
        <div class="flex flex-wrap gap-2">
          <select id="rn-often" v-model="often"><option v-for="[v, l] in kind.id === 'watch' ? GAPS : DAYS" :key="v" :value="v">{{ l }}</option><option :value="own">I'll say it below</option></select>
          <input v-if="timed" v-model="time" class="in w-auto!" type="time" aria-label="Time" required />
        </div>
      </div>
      <div>
        <span class="lab">{{ kind.label }}</span>
        <Composer ref="box" where="repeat" :placeholder="often === own ? `${kind.hint}, and how often` : kind.hint" :send="send" />
        <div class="tools mt-2"><span class="text-[13px] text-ink2">For example</span><button v-for="t in kind.like" :key="t" type="button" class="tool" @click="box!.write(t)">{{ t }}</button></div>
      </div>
    </div>
  </dialog>
</template>
