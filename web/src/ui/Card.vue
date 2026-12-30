<script setup lang="ts">
// The one box every page is made of: a heading row, then rows.
defineProps<{ title?: string; note?: string }>();
</script>
<template>
  <section class="card">
    <header v-if="title" class="cardh"><slot name="lead" /><div class="grow min-w-0"><h2 class="cut">{{ title }}</h2><p v-if="note">{{ note }}</p></div><slot name="do" /></header>
    <slot />
  </section>
</template>
