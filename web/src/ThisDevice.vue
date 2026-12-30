<script setup lang="ts">
import { ref } from "vue";
import { pickTheme, theme } from "./theme";
import Card from "./ui/Card.vue";
import Row from "./ui/Row.vue";
import Switch from "./ui/Switch.vue";

const can = ref<NotificationPermission | "none">("Notification" in window ? Notification.permission : "none");
const muted = ref((() => { try { return localStorage.getItem("notify") === "off"; } catch { return false; } })());
const toggleNotify = async (on: boolean) => {
  if (!on) {
    muted.value = true;
    try { localStorage.setItem("notify", "off"); } catch {}
    return;
  }
  if (can.value === "default") can.value = await Notification.requestPermission();
  if (can.value === "granted") {
    muted.value = false;
    try { localStorage.removeItem("notify"); } catch {}
  }
};
</script>
<template>
  <Card title="This device" note="Kept in this browser only.">
    <Row id="theme" label="Appearance"><div class="seg" role="radiogroup" aria-labelledby="theme"><button type="button" role="radio" :aria-checked="theme === 'light'" @click="pickTheme('light')">Light</button><button type="button" role="radio" :aria-checked="theme === 'dark'" @click="pickTheme('dark')">Dark</button></div></Row>
    <Row label="Notifications">
      <div class="flex items-center gap-3"><Switch v-if="can === 'granted' || can === 'default'" :on="can === 'granted' && !muted" aria-label="Notifications" @set="toggleNotify" /><span class="text-[13px] text-ink2">{{ can === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : can === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front." }}</span></div>
    </Row>
  </Card>
</template>
