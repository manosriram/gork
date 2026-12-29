<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { api, stream } from "./api";
import OpencodeKey from "./connect/OpencodeKey.vue";
import { attempt, load, setClis, toast } from "./store";
import type { Cli } from "./types";
import { cliState } from "./ui";
import Act from "./ui/Act.vue";
import Command from "./ui/Command.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import State from "./ui/State.vue";

const p = defineProps<{ c: Cli }>();
const log = ref<string[] | null>(null), busy = ref(!!p.c.installing), box = useTemplateRef("box");
const state = computed(() => cliState({ ...p.c, installing: busy.value }));
const recheck = () => attempt(api<Cli[]>(`/clis/health/check?force=1&id=${p.c.id}`, "POST").then(setClis)).then(() => load.settings());
const install = async () => {
  busy.value = true, log.value = [];
  const end: { ok?: boolean; error?: string }[] = [];
  await attempt(stream(`/clis/${p.c.id}/install`, { method: "POST" }, (e) => { if (e.done) end.push(e); else if (typeof e.line === "string") log.value = [...log.value!, e.line].slice(-400); }));
  if (end[0]) toast(end[0].ok ? `${p.c.name} is installed` : end[0].error ?? "The install didn't finish", { bad: !end[0].ok });
  await recheck();
  busy.value = false;
};
if (p.c.installing) void install(); // started from another page or device: join its log
watch(log, () => box.value?.scrollTo(0, box.value.scrollHeight), { flush: "post" });
</script>
<template>
  <div :id="`cli-${c.id}`" class="cli">
    <div class="h">
      <b>{{ c.name }}</b><State :tone="state[0]" :dot="!busy"><Spin v-if="busy" />{{ state[1] }}</State><span class="grow" />
      <Act v-if="c.installed" class="btn s" :run="recheck">Check</Act>
      <button v-else type="button" class="btn s pri" :disabled="busy" @click="install"><Icon n="dl" />{{ busy ? "Installing" : "Install" }}</button>
    </div>
    <div class="checks">
      <span><Icon :n="c.installed ? 'check' : 'x'" :class="c.installed ? 'c-teal' : 'c-rose'" />{{ !c.installed ? "Not on this server" : c.version ? `Version ${c.version.replace(/^v/, "")}` : "Installed" }}</span>
      <span v-if="c.installed"><Icon :n="c.signedIn ? 'check' : c.signedIn === false ? 'x' : 'minus'" :class="c.signedIn ? 'c-teal' : 'c-amber'" />{{ c.signedIn ? "Signed in" : c.signedIn === null ? "Couldn't tell if it's signed in" : c.id === "opencode" ? "No key yet" : "Signed out" }}</span>
      <span v-if="c.status === 'healthy'"><Icon n="clock" />Answered in {{ c.latencyMs < 1000 ? `${c.latencyMs} ms` : `${(c.latencyMs / 1000).toFixed(1)} s` }}</span>
    </div>
    <p v-if="c.error && c.status === 'degraded' && !busy" class="note">{{ c.error }}</p>
    <template v-if="c.installed && c.status === 'needs_auth' && c.authHint"><p class="note">Run this on the server, follow the link it prints, then press Check.</p><Command :text="c.authHint" /></template>
    <OpencodeKey v-if="c.id === 'opencode' && c.installed" />
    <pre v-if="log" ref="box" class="log2" :aria-label="`${c.name} install output`">{{ log.join("\n") || "Starting…" }}</pre>
  </div>
</template>
