<script setup lang="ts">
import { computed } from "vue";
import { api } from "../api";
import { useForm } from "../form";
import { attempt, store, toast } from "../store";
import Field from "../ui/Field.vue";
import Sure from "../ui/Sure.vue";
import Save from "./Save.vue";
const emit = defineEmits<{ done: [] }>();
const on = computed(() => store.integrations?.find((i) => i.id === "immich")?.status !== "off");
const { v, busy, submit } = useForm({ url: "", key: "" }, (x) => api("/immich", "PUT", x).then(() => (toast("Immich is connected"), emit("done"))));
const leave = () => attempt(api("/immich", "PUT", { url: "" })).then(() => emit("done"));
</script>
<template>
  <form class="grid gap-3" @submit.prevent="submit">
    <Field label="Address"><input v-model="v.url" class="in" type="url" placeholder="http://homelab:2283" required /></Field>
    <Field label="API key" hint="In Immich: Account Settings, API Keys."><input v-model="v.key" class="in" type="password" autocomplete="off" required /></Field>
    <div class="flex gap-2"><Save :busy="busy">{{ on ? "Replace" : "Connect" }}</Save><Sure v-if="on" class="btn s" ask="Disconnect it?" :run="leave">Disconnect</Sure></div>
  </form>
</template>
