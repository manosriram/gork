<script setup lang="ts">
// A row of a card: what it is on the left, its control on the right, at the same place in every card.
defineProps<{ label: string; for?: string; id?: string; top?: boolean }>();
</script>
<template>
  <div class="frow" :class="{ top }"><div class="rl"><component :is="$props.for ? 'label' : 'span'" :id="id" :for="$props.for">{{ label }}</component><slot name="under" /></div><div class="min-w-0"><slot /></div></div>
</template>
