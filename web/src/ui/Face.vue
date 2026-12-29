<script setup lang="ts">
// Gork's face. The picture carries its own shape: never a frame, border or background.
withDefaults(defineProps<{ size: number; mood?: "idle" | "working" | "waiting" | "incognito" }>(), { mood: "idle" });
</script>
<template><img class="gork" :src="`/avatars/${mood}.png`" :style="{ width: `${size}px`, height: `${size}px` }" alt="Gork" /></template>
