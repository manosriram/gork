<script setup lang="ts">
import { ref } from "vue";
import { copy } from "../ui";
import Icon from "./Icon.vue";
const p = defineProps<{ text: string }>();
const done = ref(false);
const press = async () => { done.value = await copy(p.text); setTimeout(() => (done.value = false), 2000); };
</script>
<template>
  <div class="cmd">
    <code>{{ text }}</code>
    <button type="button" class="btn s" @click="press"><Icon :n="done ? 'check' : 'copy'" />{{ done ? "Copied" : "Copy" }}</button>
  </div>
</template>
