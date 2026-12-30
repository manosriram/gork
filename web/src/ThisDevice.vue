<script setup lang="ts">
import { ref } from "vue";
import { applyTheme, kind, look, THEMES, type Mode } from "./theme";
import Card from "./ui/Card.vue";
import Row from "./ui/Row.vue";
import Switch from "./ui/Switch.vue";

const MODES: [Mode, string][] = [["auto", "Same as system"], ["light", "Light"], ["dark", "Dark"]];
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
    <Row id="mode" label="Appearance"><div class="seg" role="radiogroup" aria-labelledby="mode"><button v-for="[m, l] in MODES" :key="m" type="button" role="radio" :aria-checked="look.mode === m" @click="applyTheme({ mode: m })">{{ l }}</button></div></Row>
    <Row id="look" label="Theme" top>
      <div class="looks" role="radiogroup" aria-labelledby="look">
        <button v-for="[id, name, painted] in THEMES" :key="id" type="button" role="radio" :aria-checked="look.theme === id" @click="applyTheme({ theme: id })">
          <span class="lk" :class="{ painted }" :data-look="id" :data-theme="kind" aria-hidden="true"><template v-if="!painted"><i /><span><b /><em /><u /></span></template></span>{{ name }}
        </button>
      </div>
    </Row>
    <Row label="Notifications">
      <div class="flex items-center gap-3"><Switch v-if="can === 'granted' || can === 'default'" :on="can === 'granted' && !muted" aria-label="Notifications" @set="toggleNotify" /><span class="text-[13px] text-ink2">{{ can === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : can === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front." }}</span></div>
    </Row>
  </Card>
</template>
