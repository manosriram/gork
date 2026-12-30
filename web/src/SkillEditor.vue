<script setup lang="ts">
import { computed, ref, watch, watchEffect } from "vue";
import { api } from "./api";
import { go } from "./route";
import { BLANK, lookOf, type Look } from "./skill";
import { attempt, load, store, toast } from "./store";
import type { Bot } from "./types";
import { cliOf, cliState } from "./ui";
import Act from "./ui/Act.vue";
import Card from "./ui/Card.vue";
import Face from "./ui/Face.vue";
import Go from "./ui/Go.vue";
import Icon from "./ui/Icon.vue";
import { Md } from "./ui/md";
import ModelSelect from "./ui/ModelSelect.vue";
import Row from "./ui/Row.vue";
import Spin from "./ui/Spin.vue";
import Sure from "./ui/Sure.vue";
import Switch from "./ui/Switch.vue";
import { about } from "./util";

const p = defineProps<{ bot?: Bot; start?: Look }>(); // a saved skill, or a draft of a new one
const TOOLS = [["email", "Email"], ["calendar", "Calendar"], ["browser", "Browser"], ["payments", "Payments"], ["reminders", "Reminders"], ["machines", "Shell"], ["files", "Files"], ["google", "Google Workspace"], ["phone", "Phone"], ["photos", "Photos"], ["tools", "Utilities"], ["swiggy", "Swiggy"]];
const ACTING = [["ask", "Ask me first", "checks with you before every action"], ["balanced", "Ask if it's big", "acts on its own, and asks before anything big"], ["auto", "Just do it", "gets it done, and only asks before paying"]];

const master = computed(() => !!p.bot?.is_master);
const saved = computed(() => (p.bot ? lookOf(p.bot) : null));
const d = ref<Look>({ ...(saved.value ?? p.start ?? BLANK) });
const same = (a: Look | null) => JSON.stringify(d.value) === JSON.stringify(a);
const dirty = computed(() => !same(saved.value));
const reset = () => { d.value = { ...saved.value! }; said.value = null; };
// Another device changed it: follow along, unless you're in the middle of changing it here.
watch(saved, (_, was) => { if (same(was)) reset(); });
watchEffect((cleanup) => {
  if (!dirty.value || !p.bot) return;
  const stay = (e: BeforeUnloadEvent) => e.preventDefault();
  addEventListener("beforeunload", stay);
  cleanup(() => removeEventListener("beforeunload", stay));
});

const save = async () => {
  const body: Partial<Look> = { ...d.value };
  if (master.value) delete body.skills, delete body.name;
  await attempt((async () => {
    const b = await api<Bot>(p.bot ? `/bots/${p.bot.id}` : "/bots", p.bot ? "PUT" : "POST", body);
    await load.bots();
    if (p.bot) reset();
    else go(`/skills/${b.id}`, { replace: true });
    toast("Saved");
  })());
};
const remove = async () => { if (await attempt(api(`/bots/${p.bot!.id}`, "DELETE"))) go("/skills", { replace: true }), await load.bots(); };

const ask = ref(""), said = ref<{ text: string; before: Look } | null>(null), asking = ref(false);
const revise = async () => {
  if (!ask.value.trim() || asking.value) return;
  asking.value = true;
  const before = { ...d.value };
  await attempt(api(`/bots/${p.bot!.id}/revise`, "POST", { ask: ask.value, ...before }).then((r) => {
    Object.assign(d.value, { persona: r.persona, use_for: r.use_for, skills: r.skills, autonomy: r.autonomy });
    said.value = { text: r.said, before };
    ask.value = "";
  }));
  asking.value = false;
};
const undo = () => { d.value = said.value!.before; said.value = null; };

const locked = (t: string) => t === "payments" && !d.value.skills.includes("browser"); // payments happen in the browser
const tool = (t: string) => {
  const had = d.value.skills;
  d.value.skills = had.includes(t) ? had.filter((x) => x !== t && !(t === "browser" && x === "payments")) : [...had, t];
};

const runsOn = computed(() => cliOf(d.value.model ?? store.settings?.model ?? "")), runs = computed(() => store.clis?.find((c) => c.id === runsOn.value));
const preview = ref(false);
const state = computed(() => (master.value ? "Takes every job, does it, or hands it to a skill." : !p.bot ? "Look it over, then save it." : p.bot.enabled ? `On. Gork can pick it by itself, or you can type @${p.bot.name}.` : "Off. Gork won't use it until you turn it on."));
</script>
<template>
  <Card :title="bot?.name ?? (d.name || 'New skill')" :note="state">
    <template v-if="master" #lead><Face :size="32" /></template>
    <template #do>
      <button v-if="bot && dirty" type="button" class="btn s" @click="reset">Discard</button>
      <Act class="btn s pri" :disabled="!dirty || !d.name.trim() || !d.persona.trim()" :run="save">{{ bot ? "Save changes" : "Save skill" }}</Act>
    </template>

    <form v-if="bot" class="crow" @submit.prevent="revise">
      <Icon n="spark" class="text-ink2" />
      <input v-model="ask" class="bare" maxlength="1000" :placeholder="master ? 'Change how Gork works, like “keep replies shorter”' : 'Change it in your own words, like “never email anyone after 9 PM”'" aria-label="Change it in your own words" />
      <button class="btn s" :disabled="!ask.trim() || asking"><Spin v-if="asking" />{{ asking ? "Changing" : "Change" }}</button>
    </form>
    <div v-if="said" class="crow" role="status"><Icon n="check" class="c-teal" /><span class="grow">{{ said.text }} Look it over, then save.</span><button type="button" class="link" @click="undo">Undo</button></div>

    <template v-if="!master">
      <Row label="Name" for="sk-name"><input id="sk-name" v-model="d.name" class="in" maxlength="40" placeholder="Trip planning" /></Row>
      <Row label="Use it for" for="sk-for"><input id="sk-for" v-model="d.use_for" class="in" maxlength="120" :placeholder="(bot && about(bot)) || 'Flights, stays and trip prices'" /></Row>
    </template>

    <Row :label="master ? 'How Gork works' : 'What to do'" for="sk-how" top>
      <template #under><div class="seg mt-2" role="radiogroup" aria-label="Show it as"><button v-for="[v, l] in [[false, 'Write'], [true, 'Preview']] as const" :key="l" type="button" role="radio" :aria-checked="preview === v" @click="preview = v">{{ l }}</button></div></template>
      <div v-if="preview" class="in prev"><Md :text="d.persona" /></div>
      <textarea v-else id="sk-how" v-model="d.persona" class="in mono how" spellcheck="false" maxlength="4000" />
    </Row>

    <Row v-if="!master" id="sk-tools" label="Tools" top>
      <div class="tools" role="group" aria-labelledby="sk-tools">
        <button v-for="[t, l] in TOOLS" :key="t" type="button" class="tool" :aria-pressed="d.skills.includes(t)" :disabled="locked(t)" :title="locked(t) ? 'Turn on Browser first: payments happen in the browser.' : undefined" @click="tool(t)">{{ l }}</button>
      </div>
    </Row>

    <Row label="Runs on" for="sk-mdl">
      <ModelSelect id="sk-mdl" v-model="d.model" dflt />
      <p v-if="runs && runs.status !== 'healthy'" class="hint">{{ runs.name }} isn't ready ({{ cliState(runs)[1].toLowerCase() }}), so jobs for this skill fail until it is. <Go class="link" to="/settings/clis">Fix it in Settings</Go></p>
    </Row>
    <Row label="Before acting" for="sk-aut">
      <select id="sk-aut" v-model="d.autonomy" class="w-full"><option v-for="[v, l, more] in ACTING" :key="v" :value="v">{{ l }}: {{ more }}</option></select>
    </Row>
    <Row label="Commands"><div class="opt"><Switch :on="d.auto_mode" aria-label="Run commands without asking" @set="d.auto_mode = $event" /><div><b>Run without asking</b><p>Reading key files (.ssh, .env) still asks, and sudo is never used.</p></div></div></Row>
    <Row v-if="runsOn !== 'opencode'" label="CLI's own tools"><div class="opt"><Switch :on="d.native_tools" aria-label="Let the CLI use its own tools" @set="d.native_tools = $event" /><div><b>Let it use them</b><p>It may also read files, run commands and search the web by itself. Each use asks first, unless commands run without asking.</p></div></div></Row>
    <div v-if="bot && !master" class="crow"><Sure class="btn s no" icon="trash" ask="Delete this skill and its chats?" :run="remove">Delete skill</Sure></div>
  </Card>
</template>
