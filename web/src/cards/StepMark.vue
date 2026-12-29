<script setup lang="ts">
import type { Step } from "../types";
import Icon from "../ui/Icon.vue";
import Spin from "../ui/Spin.vue";
defineProps<{ status: Step["status"] | "waiting" }>();
</script>
<template>
  <span v-if="status === 'running'" class="c-teal"><Spin /></span>
  <Icon v-else :n="status === 'done' ? 'check' : status === 'error' ? 'x' : 'clock'" :class="status === 'done' ? 'c-teal' : status === 'error' ? 'c-rose' : 'c-amber'" />
</template>
