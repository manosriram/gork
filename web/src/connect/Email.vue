<script setup lang="ts">
import { computed, ref } from "vue";
import { api } from "../api";
import { useForm, useLoad } from "../form";
import { attempt, toast } from "../store";
import Field from "../ui/Field.vue";
import Spin from "../ui/Spin.vue";
import Account from "./Account.vue";
import Save from "./Save.vue";

const emit = defineEmits<{ done: [] }>();
const { data: m, look } = useLoad<{ providers: { id: string; name: string; help: string }[]; accounts: { id: string; email: string; label: string }[] }>("/mail");
const provider = ref("gmail"), help = computed(() => m.value?.providers.find((p) => p.id === provider.value)?.help);
const again = () => { look(); emit("done"); };
const { v, busy, submit } = useForm({ email: "", password: "", username: "", label: "", imap_host: "", imap_port: "993", smtp_host: "", smtp_port: "465" }, (x) =>
  api("/mail/accounts", "POST", { provider: provider.value, ...x }).then(() => (toast(`${x.email} is connected`), again())));
const remove = (id: string) => attempt(api(`/mail/accounts/${encodeURIComponent(id)}`, "DELETE")).then(again);
</script>
<template>
  <Spin v-if="!m" />
  <form v-else class="grid gap-3" @submit.prevent="submit">
    <Account v-for="a in m.accounts" :key="a.id" :name="a.email" :note="a.label" :remove="() => remove(a.id)" />
    <Field label="Add an account" :hint="help"><select v-model="provider" class="w-full"><option v-for="p in m.providers" :key="p.id" :value="p.id">{{ p.name }}</option></select></Field>
    <Field label="Email address"><input v-model="v.email" class="in" type="email" autocomplete="off" required /></Field>
    <Field label="App password"><input v-model="v.password" class="in" type="password" autocomplete="off" required /></Field>
    <template v-if="provider === 'custom'">
      <Field label="Username, if it isn't the address"><input v-model="v.username" class="in" autocomplete="off" /></Field>
      <div class="pair"><Field label="IMAP server"><input v-model="v.imap_host" class="in" required /></Field><Field label="Port"><input v-model="v.imap_port" class="in" inputmode="numeric" required /></Field></div>
      <div class="pair"><Field label="SMTP server"><input v-model="v.smtp_host" class="in" required /></Field><Field label="Port"><input v-model="v.smtp_port" class="in" inputmode="numeric" required /></Field></div>
    </template>
    <Save :busy="busy">{{ busy ? "Checking the login" : "Add account" }}</Save>
  </form>
</template>
