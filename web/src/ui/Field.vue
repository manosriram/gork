<script setup lang="ts">
defineProps<{ label: string; hint?: string }>();
</script>
<template>
  <label class="block"><span class="lab">{{ label }}</span><slot /><span v-if="hint || $slots.hint" class="hint"><slot name="hint">{{ hint }}</slot></span></label>
</template>
