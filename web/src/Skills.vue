<script setup lang="ts">
import { computed } from "vue";
import { api } from "./api";
import { iconOf } from "./icons";
import { go } from "./route";
import SkillEditor from "./SkillEditor.vue";
import SkillNew from "./SkillNew.vue";
import { attempt, load, store } from "./store";
import type { Bot } from "./types";
import Face from "./ui/Face.vue";
import Go from "./ui/Go.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";
import Switch from "./ui/Switch.vue";
import { about } from "./util";

const p = defineProps<{ id: string }>();
const list = computed(() => [...(store.bots ?? [])].sort((a, b) => b.is_master - a.is_master));
// On a phone the list is a page of its own; a wide window always has something open.
const shown = computed(() => list.value.find((b) => b.id === p.id) ?? (p.id || matchMedia("(max-width:760px)").matches ? undefined : list.value.find((b) => !b.is_master) ?? list.value[0]));
const turn = (b: Bot, enabled: boolean) => attempt(api(`/bots/${b.id}`, "PUT", { enabled })).then(() => load.bots());
</script>
<template>
  <Head title="Skills"><span class="grow" /><button type="button" class="btn pri" @click="go('/skills/new')"><Icon n="plus" />New skill</button></Head>
  <div class="skw">
    <div class="skl" :class="{ chosen: id }">
      <div v-for="b in list" :key="b.id" class="ski" :class="{ on: shown?.id === b.id }">
        <Go :to="`/skills/${b.id}`" :aria-current="shown?.id === b.id ? 'true' : undefined">
          <Face v-if="b.is_master" :size="20" /><Icon v-else :n="iconOf(b)" />
          <span class="grow min-w-0"><b>{{ b.name }}</b><small>{{ b.is_master ? "Every job starts here" : about(b) }}</small></span>
        </Go>
        <Switch v-if="!b.is_master" :on="!!b.enabled" :aria-label="`${b.name} on`" @set="turn(b, $event)" />
      </div>
    </div>
    <div class="ske">
      <button v-if="id" type="button" class="link back" @click="go('/skills')">All skills</button>
      <SkillNew v-if="id === 'new'" />
      <SkillEditor v-else-if="shown" :key="shown.id" :bot="shown" />
      <p v-else-if="id && store.bots" class="note">This skill is gone.</p>
    </div>
  </div>
</template>
