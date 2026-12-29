<script setup lang="ts">
import { ref } from "vue";
import { applyTheme, theme, type Theme } from "./theme";
import Icon from "./ui/Icon.vue";
import Switch from "./ui/Switch.vue";

const THEMES: [Theme, string][] = [["auto", "System"], ["light", "Light"], ["dark", "Dark"]];
const now = ref(theme()), can = ref<NotificationPermission | "none">("Notification" in window ? Notification.permission : "none");
const pick = (t: Theme) => { applyTheme(t); now.value = t; };
const allow = async () => { can.value = await Notification.requestPermission(); };
</script>
<template>
  <section>
    <div class="sech"><h2>This device</h2></div>
    <div class="con">
      <Icon n="eye" /><b id="look" class="grow">Theme</b>
      <div class="seg" role="radiogroup" aria-labelledby="look"><button v-for="[t, l] in THEMES" :key="t" type="button" role="radio" :aria-checked="now === t" @click="pick(t)">{{ l }}</button></div>
    </div>
    <div class="con">
      <Icon n="bell" />
      <div class="grow"><b>Notifications</b><small>{{ can === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : can === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front." }}</small></div>
      <Switch v-if="can === 'granted' || can === 'default'" :on="can === 'granted'" :disabled="can === 'granted'" aria-label="Notifications" @set="allow" />
    </div>
  </section>
</template>
