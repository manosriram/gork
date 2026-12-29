<script setup lang="ts">
import { computed, ref } from "vue";
import { iconOf } from "../icons";
import { store } from "../store";
import type { Delegation } from "../types";
import Icon from "../ui/Icon.vue";
import { Md } from "../ui/md";
import Spin from "../ui/Spin.vue";
// Work handed to a skill, with its answer when the reply doesn't already carry it.
const p = defineProps<{ d: Delegation; working?: boolean; shown?: boolean }>();
const open = ref(false), bot = computed(() => store.bots?.find((b) => b.id === p.d.bot)), bad = computed(() => p.d.result.startsWith("Error"));
</script>
<template>
  <div class="steps">
    <button type="button" :aria-expanded="open" @click="open = !open">
      <Icon n="chev" class="chev" /><Icon :n="iconOf(bot)" class="text-ink2" />
      <span class="grow cut">@{{ bot?.name ?? d.bot }}{{ d.part ? `: ${d.task}` : "" }}</span>
      <span class="st" :class="working ? 'teal' : bad ? 'rose' : 'mute'"><Spin v-if="working" />{{ working ? "Working" : bad ? "Didn't work" : "Done" }}</span>
    </button>
    <div v-if="open || (working && d.result)" class="inside">
      <p v-if="shown" class="text-ink2">Its answer is the reply below.</p>
      <Md v-else-if="d.result" :text="d.result" />
      <p v-else class="text-ink2">Nothing back yet.</p>
    </div>
  </div>
</template>
