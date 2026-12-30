<script setup lang="ts">
import { computed, ref } from "vue";
import { applyTheme, look, LOOKS, type Kind, type Mode } from "./theme";
import Card from "./ui/Card.vue";
import Row from "./ui/Row.vue";
import Switch from "./ui/Switch.vue";

const MODES: [Mode, string][] = [["auto", "Same as system"], ["light", "Light"], ["dark", "Dark"]];
// Only the themes that can show in this mode, so a pick always means something.
const kinds = computed<[Kind, string][]>(() => (look.mode === "auto" ? [["light", "When it's light"], ["dark", "When it's dark"]] : [[look.mode, "Theme"]]));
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
    <Row v-for="[k, l] in kinds" :id="`look-${k}`" :key="k" :label="l" top>
      <div class="looks" role="radiogroup" :aria-labelledby="`look-${k}`">
        <button v-for="[id, name] in LOOKS[k]" :key="id" type="button" role="radio" :aria-checked="look[k] === id" @click="applyTheme({ [k]: id })">
          <span class="lk" :data-look="id" :data-theme="k" aria-hidden="true"><i /><span><b /><em /><u /></span></span>{{ name }}
        </button>
      </div>
    </Row>
    <Row label="Notifications">
      <div class="flex items-center gap-3"><Switch v-if="can === 'granted' || can === 'default'" :on="can === 'granted' && !muted" aria-label="Notifications" @set="toggleNotify" /><span class="text-[13px] text-ink2">{{ can === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : can === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front." }}</span></div>
    </Row>
  </Card>
</template>
