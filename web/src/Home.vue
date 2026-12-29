<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import Composer from "./Composer.vue";
import { iconOf, type IconName } from "./icons";
import { startJob } from "./jobs";
import { takeCarried } from "./route";
import { store } from "./store";
import Face from "./ui/Face.vue";
import Go from "./ui/Go.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";
import { dayTime, greeting } from "./util";

// What to try, by what a skill can do.
const IDEAS: Record<string, string> = { email: "what did I miss today?", machines: "check the backups", calendar: "what's on tomorrow?", browser: "book a table for two on Friday", photos: "find photos from last weekend", files: "find the latest invoice", swiggy: "order something light for dinner" };

const ideas = computed(() => {
  const out: [IconName, string][] = [], used = new Set<string>();
  for (const [k, idea] of Object.entries(IDEAS)) {
    // The skill with the fewest tools is the one made for it.
    const b = (store.bots ?? []).filter((x) => !x.is_master && x.enabled && x.skills.includes(k)).sort((x, y) => x.skills.length - y.skills.length)[0];
    if (!b || used.has(b.id) || out.length === 3) continue;
    used.add(b.id), out.push([iconOf(b), `@${b.name} ${idea}`]);
  }
  return [...out, ["repeat", "Remind me to call the bank at 10"] as [IconName, string]];
});
const next = computed(() => (store.tasks ?? []).filter((t) => t.enabled && t.next_run_at).sort((a, b) => a.next_run_at! - b.next_run_at!).slice(0, 4));
const start = takeCarried(), box = useTemplateRef("box");
</script>
<template>
  <Head title="New job" />
  <div class="scroll">
    <div class="home">
      <div class="hello"><Face :size="68" /><div><h1>{{ greeting() }}</h1><p>What should I take care of?</p></div></div>
      <Go v-if="store.clis && !store.clis.some((c) => c.status === 'healthy')" class="banner" to="/settings"><Icon n="warn" /><span class="grow">Gork needs an agent CLI to think with, and none is ready. Set one up in Settings.</span><Icon n="chev" /></Go>
      <Composer ref="box" where="home" placeholder="Describe a job, or type @ to pick a skill" :start="start" :send="startJob" />
      <div class="chips"><button v-for="[icon, t] in ideas" :key="t" type="button" class="chip" @click="box!.write(t)"><Icon :n="icon" />{{ t }}</button></div>
      <section class="mt-13">
        <div class="sech"><h2 class="grow">Coming up</h2><Go class="link" to="/repeats">All repeats</Go></div>
        <Go v-for="t in next" :key="t.id" class="up" :to="`/repeats/${t.id}`">
          <span class="when">{{ dayTime(new Date(t.next_run_at!)) }}</span><b class="grow cut font-semibold!">{{ t.title }}</b><small>{{ t.condition ? "Quiet check" : t.action === "remind" ? "Reminder" : t.when.split(" · ")[0] }}</small>
        </Go>
        <p v-if="store.tasks && !next.length" class="note">Nothing is scheduled. Ask for something "every morning" and it shows up here.</p>
      </section>
    </div>
  </div>
</template>
