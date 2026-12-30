<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import type { IconName } from "../icons";
import Act from "./Act.vue";
import Icon from "./Icon.vue";
// Asks once more before something that can't be undone: the button turns into its question.
defineOptions({ inheritAttrs: false });
defineProps<{ run: () => unknown; ask: string; icon?: IconName }>();
const asked = ref(false);
let t: ReturnType<typeof setTimeout>;
const press = () => { asked.value = true; t = setTimeout(() => (asked.value = false), 4000); };
onUnmounted(() => clearTimeout(t));
</script>
<template>
  <Act v-if="asked" class="btn s no" :run="run">{{ ask }}</Act>
  <button v-else type="button" v-bind="$attrs" @click="press"><Icon v-if="icon" :n="icon" /><slot /></button>
</template>
