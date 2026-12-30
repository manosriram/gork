<script setup lang="ts">
import { api } from "../api";
import { useForm, useLoad } from "../form";
import { attempt, toast } from "../store";
import Field from "../ui/Field.vue";
import Sure from "../ui/Sure.vue";
import Save from "./Save.vue";
const emit = defineEmits<{ done: [] }>();
const { data: w, look } = useLoad<{ has_key: boolean; from_env: boolean }>("/web");
const again = () => { look(); emit("done"); };
const { v, busy, submit } = useForm({ key: "" }, (x) => api("/web/key", "PUT", x).then(() => (toast("Web search is on"), again())));
const remove = () => attempt(api("/web/key", "PUT", { key: "" })).then(again);
</script>
<template>
  <p v-if="w?.from_env">The key comes from GORK_BRAVE_KEY on the server.</p>
  <form v-else class="grid gap-3" @submit.prevent="submit">
    <Field label="API key">
      <input v-model="v.key" class="in" type="password" autocomplete="off" required />
      <template #hint>Free from <a class="link" href="https://api-dashboard.search.brave.com/app/keys" target="_blank" rel="noreferrer">Brave Search</a>. Without it, Gork reads pages but can't search.</template>
    </Field>
    <div class="flex gap-2"><Save :busy="busy">{{ w?.has_key ? "Replace" : "Save" }}</Save><Sure v-if="w?.has_key" class="btn s" ask="Remove the key?" :run="remove">Remove</Sure></div>
  </form>
</template>
