<script setup lang="ts">
import type { TaskCard } from "../types";
import Go from "../ui/Go.vue";
import Icon from "../ui/Icon.vue";
defineProps<{ t: TaskCard }>();
</script>
<template><Go class="sched" :to="`/repeats/${t.id}`"><Icon n="repeat" /><b class="cut">{{ t.title }}</b><span>{{ t.when }}</span></Go></template>
