<script setup lang="ts">
import { ref } from "vue";
import { api } from "../api";
import Command from "../ui/Command.vue";
import Spin from "../ui/Spin.vue";
// The phone connects to Gork, not the other way: this says where.
const url = ref<string | null>(null);
void api<{ url?: string }>("/remote").then((r) => (url.value = r.url ?? ""), () => (url.value = ""));
</script>
<template>
  <div class="grid gap-3">
    <p>Install <a class="link" href="https://github.com/manosriram/gork/releases/latest" target="_blank" rel="noreferrer">gork.apk</a> on the phone, turn on Tailscale there with the same account, and type this address in the app.</p>
    <Spin v-if="url === null" /><Command v-else-if="url" :text="url" /><p v-else>Tailscale isn't running on this server yet. Start it, and the address shows here.</p>
  </div>
</template>
