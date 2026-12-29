<script setup lang="ts">
import { computed, ref } from "vue";
import { api } from "./api";
import { useForm, useLoad } from "./form";
import { attempt } from "./store";
import Sure from "./ui/Sure.vue";

const { data: m, look } = useLoad<{ id: number; text: string }[]>("/memory", true), all = ref(false);
const shown = computed(() => (all.value ? m.value : m.value?.slice(0, 6)));
const { v, busy, submit } = useForm({ text: "" }, (x) => api("/memory", "POST", x).then(look));
</script>
<template>
  <section class="mb-8">
    <div class="sech"><h2>What Gork remembers</h2></div>
    <div v-for="x in shown" :key="x.id" class="acct"><p class="grow min-w-0 wrap-anywhere">{{ x.text }}</p><Sure class="ib" icon="trash" :aria-label="`Forget: ${x.text}`" ask="Forget it?" :run="() => attempt(api(`/memory/${x.id}`, 'DELETE')).then(look)" /></div>
    <p v-if="m && !m.length" class="note mt-0! mb-3">Nothing yet. Gork saves what you ask it to remember.</p>
    <button v-if="m && m.length > 6 && !all" type="button" class="link mb-3" @click="all = true">Show all {{ m.length }}</button>
    <form class="mt-2 flex gap-2" @submit.prevent="submit"><input v-model="v.text" class="in" placeholder="I'm vegetarian" aria-label="Something to remember" maxlength="500" required /><button class="btn" :disabled="busy">Add</button></form>
  </section>
</template>
