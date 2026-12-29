<script setup lang="ts">
import type { Tone } from "../ui";
defineProps<{ tone: Tone; pill?: boolean; dot?: boolean }>();
</script>
<template><span :class="['st', tone, { pill }]"><span v-if="dot" class="dot" aria-hidden="true" /><slot /></span></template>
