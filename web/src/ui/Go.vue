<script setup lang="ts">
import { go } from "../route";
// An in-page link: middle click and "open in new tab" still work.
const p = defineProps<{ to: string }>();
const click = (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(p.to);
};
</script>
<template><a :href="to" @click="click"><slot /></a></template>
