<script setup lang="ts">
import { api } from "../api";
import { useForm, useLoad } from "../form";
import { attempt } from "../store";
import Field from "../ui/Field.vue";
import Spin from "../ui/Spin.vue";
import Account from "./Account.vue";
import Save from "./Save.vue";
import SignIn from "./SignIn.vue";

type Who = { email: string; drive?: boolean; needs_reconnect?: boolean; storage?: string };
const emit = defineEmits<{ done: [] }>();
const { data: g, look } = useLoad<{ client_id: string | null; accounts: Who[] }>("/google");
const again = () => { look(); emit("done"); };
const { v, busy, submit } = useForm({ client_id: "", client_secret: "" }, (x) => api("/google/client", "PUT", x).then(again));
const note = (a: Who) => (a.needs_reconnect ? "Signed out. Sign in again below" : [a.drive ? "Calendar and Drive" : "Calendar only", a.storage].filter(Boolean).join(", "));
const remove = (a: Who) => attempt(api(`/google/accounts/${encodeURIComponent(a.email)}`, "DELETE")).then(again);
</script>
<template>
  <Spin v-if="!g" />
  <form v-else-if="!g.client_id" class="grid gap-3" @submit.prevent="submit">
    <p>Gork signs in to Google as an app of your own. In <a class="link" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Google Cloud credentials</a>, make an OAuth client of type <b>Desktop app</b> and paste it here.</p>
    <Field label="Client ID"><input v-model="v.client_id" class="in" autocomplete="off" required /></Field>
    <Field label="Client secret"><input v-model="v.client_secret" class="in" type="password" autocomplete="off" required /></Field>
    <Save :busy="busy">Save</Save>
  </form>
  <div v-else class="grid gap-3">
    <Account v-for="a in g.accounts" :key="a.email" :name="a.email" :warn="a.needs_reconnect" :note="note(a)" :remove="() => remove(a)" />
    <SignIn path="google" name="Google" host="127.0.0.1" @done="again" />
  </div>
</template>
