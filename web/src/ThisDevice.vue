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
const allow = async () => { can.value = await Notification.requestPermission(); };
</script>
<template>
  <Card title="This device" note="Kept in this browser only.">
    <Row id="mode" label="Appearance"><div class="seg" role="radiogroup" aria-labelledby="mode"><button v-for="[m, l] in MODES" :key="m" type="button" role="radio" :aria-checked="look.mode === m" @click="applyTheme({ mode: m })">{{ l }}</button></div></Row>
    <Row v-for="[k, l] in kinds" :id="`look-${k}`" :key="k" :label="l" top>
      <div class="looks" role="radiogroup" :aria-labelledby="`look-${k}`">
        <button v-for="[id, name, painted] in LOOKS[k]" :key="id" type="button" role="radio" :aria-checked="look[k] === id" @click="applyTheme({ [k]: id })">
          <span class="lk" :class="{ painted }" :data-look="id" aria-hidden="true"><template v-if="!painted"><i /><span><b /><em /><u /></span></template></span>{{ name }}
        </button>
      </div>
    </Row>
    <Row label="Notifications">
      <div class="flex items-center gap-3"><Switch v-if="can === 'granted' || can === 'default'" :on="can === 'granted'" :disabled="can === 'granted'" aria-label="Notifications" @set="allow" /><span class="text-[13px] text-ink2">{{ can === "none" ? "Browsers only allow them over HTTPS. Open Gork at its Tailscale address." : can === "denied" ? "Blocked. Allow them in this site's browser settings." : "When something needs you and this page isn't in front." }}</span></div>
    </Row>
  </Card>
</template>
