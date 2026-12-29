<script setup lang="ts">
import { computed, ref } from "vue";
import type { Step } from "../types";
import Icon from "../ui/Icon.vue";
import { stepState } from "../util";
import StepMark from "./StepMark.vue";
// What was done for a reply: one line that opens into the steps.
const p = defineProps<{ steps: Step[]; live?: boolean; waiting?: boolean }>();
const open = ref(p.live), bad = computed(() => p.steps.filter((s) => s.status === "error").length);
</script>
<template>
  <div v-if="steps.length" class="steps">
    <button type="button" :aria-expanded="open" @click="open = !open">
      <Icon n="chev" class="chev" />
      <span class="grow">{{ steps.length }} step{{ steps.length > 1 ? "s" : "" }}</span>
      <span v-if="waiting" class="st amber">waiting for you</span><span v-else-if="bad" class="st mute">{{ bad }} didn't work</span>
    </button>
    <template v-if="open">
      <div v-for="(s, i) in steps" :key="s.id" class="step">
        <StepMark :status="stepState(s, i === steps.length - 1, live, waiting)" />
        <span class="name">{{ s.label }}</span><span v-if="s.detail" class="d cut">{{ s.detail }}</span>
      </div>
    </template>
  </div>
</template>
