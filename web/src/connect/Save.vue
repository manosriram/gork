<script setup lang="ts">
import Spin from "../ui/Spin.vue";
defineProps<{ busy: boolean; disabled?: boolean }>();
</script>
<template><div><button class="btn pri s" :disabled="busy || disabled"><Spin v-if="busy" /><slot /></button></div></template>
