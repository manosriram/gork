<script setup lang="ts">
import { ref } from "vue";
import { api } from "./api";
import { BLANK, type Look } from "./skill";
import SkillEditor from "./SkillEditor.vue";
import { attempt } from "./store";
import { vFocus } from "./ui/focus";
import Spin from "./ui/Spin.vue";

const idea = ref(""), draft = ref<Look | null>(null), busy = ref(false);
const make = async () => {
  if (!idea.value.trim() || busy.value) return;
  busy.value = true;
  await attempt(api<Look>("/bots/draft", "POST", { idea: idea.value }).then((d) => (draft.value = { ...BLANK, ...d })));
  busy.value = false;
};
</script>
<template>
  <SkillEditor v-if="draft" :start="draft" />
  <form v-else class="max-w-xl" @submit.prevent="make">
    <div class="sktop"><div><h2>What should Gork do your way?</h2><p>Say it in a sentence. Gork drafts the skill, and nothing is saved until you've looked it over.</p></div></div>
    <textarea v-model="idea" v-focus class="in" rows="4" aria-label="What should Gork do your way?" placeholder="When I plan trips, compare the total price with bags and prefer morning flights" maxlength="500" />
    <div class="act mt-3"><button class="btn pri" :disabled="!idea.trim() || busy"><Spin v-if="busy" />{{ busy ? "Drafting" : "Draft it" }}</button><button type="button" class="btn" @click="draft = { ...BLANK }">Fill it in myself</button></div>
  </form>
</template>
