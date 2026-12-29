<script setup lang="ts">
import { navOpen } from "../route";
import Icon from "./Icon.vue";
defineProps<{ title?: string }>();
</script>
<template>
  <header class="head">
    <button type="button" class="ib menu" aria-label="Open the job list" @click="navOpen = true"><Icon n="menu" /></button>
    <h1 class="cut"><slot name="title">{{ title }}</slot></h1>
    <slot />
  </header>
</template>
