<script setup lang="ts">
import Sure from "../ui/Sure.vue";
defineProps<{ name: string; note?: string; warn?: boolean; remove: () => unknown }>();
</script>
<template>
  <div class="acct"><div class="grow min-w-0"><b class="cut">{{ name }}</b><small v-if="note" :class="{ 'c-amber': warn }">{{ note }}</small></div><Sure class="ib" icon="trash" :aria-label="`Remove ${name}`" ask="Remove it?" :run="remove" /></div>
</template>
