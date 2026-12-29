<script setup lang="ts">
import { computed, ref } from "vue";
import { api } from "../api";
import { attempt, load } from "../store";
import type { Approval } from "../types";
import Act from "../ui/Act.vue";
import Icon from "../ui/Icon.vue";
import { askParts } from "../util";
import Rows from "./Rows.vue";
// Something waiting for the user: a yes or no, or a question with choices.
const p = defineProps<{ a: Approval }>();
defineEmits<{ browser: [id: number] }>();
const own = ref(""), ask = computed(() => askParts(p.a));
const say = (body: object) => attempt(api(`/approvals/${p.a.id}`, "POST", body)).then(() => Promise.all([load.approvals(), load.jobs()]));
const answer = () => { if (own.value.trim()) void say({ answer: own.value.trim() }); };
</script>
<template>
  <div class="ask" role="group" :aria-label="ask.title">
    <div class="hd"><Icon n="clock" />{{ a.kind === "question" ? "Needs your answer" : a.kind === "handoff" ? "Your turn" : "Needs your approval" }}<span v-if="a.bot_id !== 'gork' && a.bot_name" class="at">@{{ a.bot_name }}</span></div>
    <h2>{{ ask.title }}</h2>
    <Rows :rows="ask.rows" :rest="ask.rest" :code="!a.kind" />
    <p v-if="a.kind === 'payment'" class="warn">{{ a.reason === ask.title ? "This spends money." : a.reason }}</p>
    <template v-if="a.kind === 'question'">
      <div v-if="a.options?.length" class="act"><Act v-for="o in a.options" :key="o" class="btn" :run="() => say({ answer: o })">{{ o }}</Act></div>
      <form v-if="a.allow_other || !a.options?.length" class="act" @submit.prevent="answer">
        <input v-model="own" class="in grow" :placeholder="a.options?.length ? 'Or your own answer' : 'Your answer'" aria-label="Your answer" maxlength="500" />
        <button class="btn ok" :disabled="!own.trim()">Answer</button>
      </form>
      <div class="act"><Act class="btn s no" :run="() => say({ approve: false })">Skip</Act></div>
    </template>
    <div v-else class="act">
      <button v-if="a.kind === 'handoff'" type="button" class="btn pri" @click="$emit('browser', a.conversation_id)"><Icon n="globe" />Open the browser</button>
      <Act class="btn ok" :run="() => say({ approve: true })">{{ a.kind === "handoff" ? "I'm done" : a.kind === "payment" ? "Approve payment" : "Approve" }}</Act>
      <Act class="btn no" :run="() => say({ approve: false })">{{ a.kind === "handoff" ? "Can't do it" : "Deny" }}</Act>
    </div>
  </div>
</template>
