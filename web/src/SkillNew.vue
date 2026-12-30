<script setup lang="ts">
import { ref } from "vue";
import { api } from "./api";
import { BLANK, type Look } from "./skill";
import SkillEditor from "./SkillEditor.vue";
import { attempt } from "./store";
import Card from "./ui/Card.vue";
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
  <Card v-else title="What should Gork do your way?" note="Say it in a sentence. Gork drafts the skill, and nothing is saved until you've looked it over.">
    <form class="tell" @submit.prevent="make">
      <textarea v-model="idea" v-focus class="in" rows="4" aria-label="What should Gork do your way?" placeholder="When I plan trips, compare the total price with bags and prefer morning flights" maxlength="500" />
      <div class="act"><button class="btn s pri" :disabled="!idea.trim() || busy"><Spin v-if="busy" />{{ busy ? "Drafting" : "Draft it" }}</button><button type="button" class="btn s" @click="draft = { ...BLANK }">Fill it in myself</button></div>
    </form>
  </Card>
</template>
