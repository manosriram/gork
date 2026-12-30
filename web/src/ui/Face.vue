<script lang="ts">
import { ref } from "vue";
/** Incognito is on in the message box that's on the page: every Gork turns black and white. */
export const unseen = ref(false);
</script>
<script setup lang="ts">
import { computed } from "vue";
// Gork's face. The picture carries its own shape: never a frame, border or background.
const p = withDefaults(defineProps<{ size: number; mood?: "idle" | "working" | "waiting" | "incognito" }>(), { mood: "idle" });
const bw = computed(() => unseen.value || p.mood === "incognito");
</script>
<template>
  <span class="gork" :class="{ bw }" :style="{ width: `${size}px`, height: `${size}px` }">
    <img :src="`/avatars/${mood}.png`" alt="Gork" />
    <!-- At rest it has a face of its own for this, faded in on top. Working and waiting keep their look, without colour. -->
    <img v-if="mood === 'idle'" class="over" src="/avatars/incognito.png" alt="" />
  </span>
</template>
