<script setup lang="ts">
import { ref } from "vue";
import type { IconName } from "../icons";
import Icon from "./Icon.vue";
import Spin from "./Spin.vue";
// A button that shows it's working until its action ends.
const p = defineProps<{ run: () => unknown; icon?: IconName; disabled?: boolean }>();
const busy = ref(false);
const press = async () => {
  busy.value = true;
  try { await p.run(); } finally { busy.value = false; }
};
</script>
<template><button type="button" :disabled="disabled || busy" :aria-busy="busy" @click="press"><Spin v-if="busy" /><Icon v-else-if="icon" :n="icon" /><slot /></button></template>
