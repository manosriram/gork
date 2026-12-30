<script setup lang="ts">
import { computed } from "vue";
import { store } from "../store";
import type { FileRef } from "../types";
import Icon from "../ui/Icon.vue";
import { clock, runAsk, utc } from "../util";
import Files from "./Files.vue";
// What the user wrote, or a repeat asked for them.
const p = defineProps<{ m: { content: string; files?: FileRef[]; created_at?: string } }>();
const run = computed(() => runAsk(p.m.content));
// "@Mail" at the start or after a space reads as a skill: every second part is one.
const parts = computed(() => {
  const text = run.value?.prompt ?? p.m.content, names = (store.bots ?? []).filter((b) => !b.is_master).map((b) => b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return names.length ? text.split(new RegExp(`(?<=^|\\s)(@(?:${names.join("|")}))(?![\\p{L}\\p{N}])`, "iu")) : [text];
});
</script>
<template>
  <div class="msg">
    <div class="me" aria-hidden="true"><Icon v-if="run" n="repeat" /><template v-else>You</template></div>
    <div class="grow">
      <div class="who"><b>{{ run ? run.title : "You" }}</b><time v-if="m.created_at">{{ clock(utc(m.created_at)) }}</time><time v-if="run">repeat</time></div>
      <p class="whitespace-pre-wrap"><template v-for="(x, i) in parts" :key="i"><span v-if="i % 2" class="at">{{ x }}</span><template v-else>{{ x }}</template></template></p>
      <Files v-if="m.files?.length" :files="m.files" />
    </div>
  </div>
</template>
