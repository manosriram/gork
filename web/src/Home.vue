<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import Composer from "./Composer.vue";
import { iconOf, type IconName } from "./icons";
import { startJob } from "./jobs";
import { takeCarried } from "./route";
import { load, store } from "./store";
import Face from "./ui/Face.vue";
import Go from "./ui/Go.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";
import { dayTime, greeting } from "./util";

// Before Gork knows what you ask for: what to try, by what a skill can do.
const IDEAS: Record<string, string> = { email: "what did I miss today?", machines: "check the backups", calendar: "what's on tomorrow?", browser: "book a table for two on Friday", photos: "find photos from last weekend", files: "find the latest invoice", swiggy: "order something light for dinner" };
const FEW = 3;

const ideas = computed(() => {
  if (!store.suggestions || !store.bots) return [];
  const bots = store.bots.filter((b) => !b.is_master && b.enabled).sort((a, b) => b.name.length - a.name.length); // "@Mail Helper" before "@Mail"
  // What the server learned from your own prompts comes first.
  const out = store.suggestions.map((t): [IconName, string] => {
    const b = bots.find((x) => t.toLowerCase().startsWith(`@${x.name.toLowerCase()} `));
    return [b ? iconOf(b) : "spark", t];
  });
  const used = new Set<string>();
  for (const [k, idea] of Object.entries(IDEAS)) {
    // The skill with the fewest tools is the one made for it.
    const b = bots.filter((x) => x.skills.includes(k)).sort((x, y) => x.skills.length - y.skills.length)[0], t = b && `@${b.name} ${idea}`;
    if (!t || used.has(b.id) || out.length >= FEW || out.some(([, x]) => x.toLowerCase() === t.toLowerCase())) continue;
    used.add(b.id), out.push([iconOf(b), t]);
  }
  return out;
});
void load.suggestions(); // another time of day, other guesses
const next = computed(() => (store.tasks ?? []).filter((t) => t.enabled && t.next_run_at).sort((a, b) => a.next_run_at! - b.next_run_at!).slice(0, 4));
const start = takeCarried(), box = useTemplateRef("box");
</script>
<template>
  <Head title="New job" />
  <div class="scroll">
    <div class="home">
      <div class="hello"><Face :size="60" /><div><h1>{{ greeting() }}</h1><p>What should I take care of?</p></div></div>
      <Go v-if="store.clis && !store.clis.some((c) => c.status === 'healthy')" class="banner" to="/settings/clis"><Icon n="warn" /><span class="grow">Gork needs an agent CLI to think with, and none is ready. Set one up in Settings.</span><Icon n="chev" /></Go>
      <Composer ref="box" where="home" placeholder="Describe a job, or type @ to pick a skill" :start="start" :send="startJob" />
      <div class="chips" aria-label="Suggestions" role="group"><button v-for="[icon, t] in ideas" :key="t" type="button" class="chip" :title="t" @click="box!.write(t)"><Icon :n="icon" /><span class="cut">{{ t }}</span></button></div>
      <section class="mt-8">
        <div class="sech"><h2 class="grow">Coming up</h2><Go class="link" to="/repeats">All repeats</Go></div>
        <Go v-for="t in next" :key="t.id" class="up" :to="`/repeats/${t.id}`">
          <span class="when">{{ dayTime(new Date(t.next_run_at!)) }}</span><b class="grow cut font-semibold!">{{ t.title }}</b><small>{{ t.condition ? "Quiet check" : t.action === "remind" ? "Reminder" : t.when.split(" · ")[0] }}</small>
        </Go>
        <p v-if="store.tasks && !next.length" class="note">Nothing is scheduled. <Go class="link" to="/repeats/new">Set up a repeat</Go> and it shows up here.</p>
      </section>
    </div>
  </div>
</template>
