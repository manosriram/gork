<script setup lang="ts">
import { ref } from "vue";
import { api } from "../api";
import { useForm } from "../form";
import { attempt, toast } from "../store";
import Act from "../ui/Act.vue";
import Field from "../ui/Field.vue";
import Save from "./Save.vue";

// Sign-in on another site that only comes back to the server's own address: open it, then paste where it ended up.
const p = defineProps<{ path: "google" | "swiggy"; name: string; host: "127.0.0.1" | "localhost" }>();
const emit = defineEmits<{ done: [] }>();
const url = ref(""), local = ["127.0.0.1", "localhost"].includes(location.hostname);
// Any port does: nothing has to listen where the address is pasted.
const redirect = `http://${p.host}:${(location.hostname === p.host && location.port) || 7790}/api/${p.path}/callback`;
const start = () => attempt(api<{ url: string }>(`/${p.path}/connect`, "POST", { redirect }).then((r) => (url.value = r.url)));
const end = () => { url.value = ""; emit("done"); };
const { v, busy, submit } = useForm({ url: "" }, (x) => api(`/${p.path}/finish`, "POST", x).then(() => (toast(`${p.name} is connected`), end())));
</script>
<template>
  <div v-if="!url"><Act class="btn pri s" :run="start">Sign in with {{ name }}</Act></div>
  <form v-else class="grid gap-3" @submit.prevent="submit">
    <ol class="howto">
      <li><a class="link" :href="url" target="_blank" rel="noreferrer">Open {{ name }}'s sign-in</a> and allow access.</li>
      <li>{{ local ? "If it ends on a page that says Connected, you're done. Otherwise copy" : "It ends on a page that doesn't load. That's expected. Copy" }} that page's whole address.</li>
      <li>Paste it here.</li>
    </ol>
    <Field label="The address it ended on"><input v-model="v.url" class="in" :placeholder="`${redirect}?state=…`" autocomplete="off" /></Field>
    <div class="flex gap-2"><Save :busy="busy" :disabled="!v.url.trim()">Finish</Save><button type="button" class="btn s" @click="end">{{ local ? "Done" : "Cancel" }}</button></div>
  </form>
</template>
