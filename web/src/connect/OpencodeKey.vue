<script setup lang="ts">
import { ref } from "vue";
import { api } from "../api";
import { useForm } from "../form";
import { load, store, toast } from "../store";
import Field from "../ui/Field.vue";
import Spin from "../ui/Spin.vue";
const open = ref(false);
const { v, busy, submit } = useForm({ apiKey: "" }, (x) => api("/settings", "PUT", x).then(() => { open.value = false; toast("Key saved"); return Promise.all([load.settings(), load.clis()]); }));
</script>
<template>
  <p v-if="store.settings?.hasApiKey && !open" class="note">Uses your OpenCode Go key. <button type="button" class="link" @click="open = true">Replace it</button></p>
  <form v-else class="mt-3 flex items-end gap-2" @submit.prevent="submit">
    <div class="grow"><Field label="OpenCode Go key"><input v-model="v.apiKey" class="in" type="password" autocomplete="off" placeholder="From opencode.ai" required /></Field></div>
    <button class="btn" :disabled="busy"><Spin v-if="busy" />Save</button>
  </form>
</template>
