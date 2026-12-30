<script setup lang="ts">
defineProps<{ rows: [string, string][]; rest: string; code?: boolean }>();
</script>
<template>
  <dl v-if="rows.length"><div v-for="[k, v] in rows" :key="k" class="contents"><dt>{{ k }}</dt><dd>{{ v }}</dd></div></dl>
  <pre v-if="rest && code" class="code">{{ rest }}</pre>
  <p v-else-if="rest" class="rest">{{ rest }}</p>
</template>
