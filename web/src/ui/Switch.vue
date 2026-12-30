<script setup lang="ts">
defineProps<{ on: boolean }>();
defineEmits<{ set: [on: boolean] }>();
</script>
<template><button type="button" class="sw" role="switch" :aria-checked="on" @click="$emit('set', !on)" /></template>
