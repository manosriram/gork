<script setup lang="ts">
import { computed } from "vue";
import type { FileRef } from "../types";
import Icon from "../ui/Icon.vue";
import { isPicture, size } from "../util";
const p = defineProps<{ files: FileRef[] }>();
const pics = computed(() => p.files.filter(isPicture)), rest = computed(() => p.files.filter((f) => !isPicture(f)));
</script>
<template>
  <div v-if="pics.length" class="pics"><a v-for="f in pics" :key="f.url" :href="f.url.startsWith('/api/photos/') ? `${f.url}?size=preview` : f.url" target="_blank" rel="noreferrer"><img :src="f.url" :alt="f.name" loading="lazy" /></a></div>
  <div v-if="rest.length" class="files out"><a v-for="f in rest" :key="f.url" :href="f.url" :download="f.name"><Icon n="dl" /><span class="cut max-w-64">{{ f.name }}</span><small>{{ size(f.size) }}</small></a></div>
</template>
