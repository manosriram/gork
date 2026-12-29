<script setup lang="ts">
import { ICONS, type IconName } from "../icons";
defineProps<{ n: IconName }>();
</script>
<template><svg class="i" viewBox="0 0 16 16" aria-hidden="true" v-html="ICONS[n]" /></template>
