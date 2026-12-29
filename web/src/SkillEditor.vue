<script setup lang="ts">
import { computed, ref, watch, watchEffect } from "vue";
import { api } from "./api";
import { go } from "./route";
import { BLANK, lookOf, type Look } from "./skill";
import { attempt, load, store, toast } from "./store";
import type { Bot } from "./types";
import { cliOf, cliState, plainModel } from "./ui";
import Act from "./ui/Act.vue";
import Face from "./ui/Face.vue";
import Field from "./ui/Field.vue";
import Go from "./ui/Go.vue";
import Icon from "./ui/Icon.vue";
import { Md } from "./ui/md";
import Spin from "./ui/Spin.vue";
import State from "./ui/State.vue";
import Sure from "./ui/Sure.vue";
import Switch from "./ui/Switch.vue";
import { about } from "./util";

const p = defineProps<{ bot?: Bot; start?: Look }>(); // a saved skill, or a draft of a new one
const TOOLS = [["email", "Email"], ["calendar", "Calendar"], ["browser", "Browser"], ["payments", "Payments"], ["reminders", "Reminders"], ["machines", "Shell"], ["files", "Files"], ["google", "Google Workspace"], ["phone", "Phone"], ["photos", "Photos"], ["tools", "Utilities"], ["swiggy", "Swiggy"]];
const ACTING = [["ask", "Ask me first", "Checks with you before every action."], ["balanced", "Ask if it's big", "Acts on its own, and asks before anything big."], ["auto", "Just do it", "Gets it done, and only asks before paying."]];
const CLIS = [["claude-code", "Claude Code"], ["agy", "Antigravity"], ["opencode", "OpenCode"]];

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

const models = computed(() => store.settings?.models ?? []), name = (id: string) => plainModel(models.value.find((m) => m.id === id), id);
const dflt = computed(() => store.settings?.model ?? ""), runsOn = computed(() => cliOf(d.value.model ?? dflt.value));
const cli = computed(() => (d.value.model ? cliOf(d.value.model) : "")), runs = computed(() => store.clis?.find((c) => c.id === runsOn.value));
const own = computed(() => models.value.filter((m) => cliOf(m.id) === cli.value));
const clis = computed(() => CLIS.map(([id, label]) => ({ id, label, state: (() => { const c = store.clis?.find((x) => x.id === id); return c && cliState(c); })(), first: models.value.find((m) => cliOf(m.id) === id)?.id })));
const pickCli = (c: { id: string; first?: string }) => { if (cli.value !== c.id && c.first) d.value.model = cliOf(dflt.value) === c.id ? dflt.value : c.first; };
</script>
<template>
  <div class="max-w-4xl">
    <div class="sktop">
      <Face v-if="master" :size="44" />
      <div class="grow min-w-0">
        <h2>{{ bot?.name ?? (d.name || "New skill") }}</h2>
        <p>{{ master ? "Takes every job, does it, or hands it to a skill." : !bot ? "Look it over, then save it." : bot.enabled ? `On. Gork can pick it by itself, or you can type @${bot.name}.` : "Off. Gork won't use it until you turn it on." }}</p>
      </div>
      <button v-if="bot && dirty" type="button" class="btn" @click="reset">Discard</button>
      <Act class="btn pri" :disabled="!dirty || !d.name.trim() || !d.persona.trim()" :run="save">{{ bot ? "Save changes" : "Save skill" }}</Act>
    </div>

    <form v-if="bot" class="talk" @submit.prevent="revise">
      <Icon n="spark" class="text-ink2" />
      <input v-model="ask" maxlength="1000" :placeholder="master ? 'Change how Gork works, like “keep replies shorter”' : 'Change it in your own words, like “never email anyone after 9 PM”'" aria-label="Change it in your own words" />
      <button class="btn s" :disabled="!ask.trim() || asking"><Spin v-if="asking" />{{ asking ? "Changing" : "Change" }}</button>
    </form>
    <div v-if="said" class="said" role="status"><Icon n="check" class="c-teal" /><span class="grow">{{ said.text }} Look it over, then save.</span><button type="button" class="link" @click="undo">Undo</button></div>

    <div v-if="!master" class="two fld">
      <Field label="Name"><input v-model="d.name" class="in" maxlength="40" placeholder="Trip planning" /></Field>
      <Field label="Use it for"><input v-model="d.use_for" class="in" maxlength="120" :placeholder="(bot && about(bot)) || 'Flights, stays and trip prices'" /></Field>
    </div>

    <div class="fld">
      <h3 id="how">{{ master ? "How Gork works" : "What to do" }}</h3>
      <div class="md">
        <div><div class="cap">Markdown</div><textarea v-model="d.persona" aria-labelledby="how" spellcheck="false" maxlength="4000" /></div>
        <div><div class="cap">Preview</div><div class="prev"><Md :text="d.persona" /></div></div>
      </div>
    </div>

    <div v-if="!master" class="fld">
      <h3>Tools it can use</h3>
      <div class="tools">
        <button v-for="[t, l] in TOOLS" :key="t" type="button" class="tool" :aria-pressed="d.skills.includes(t)" :disabled="locked(t)" :title="locked(t) ? 'Turn on Browser first: payments happen in the browser.' : undefined" @click="tool(t)"><Icon v-if="d.skills.includes(t)" n="check" />{{ l }}</button>
      </div>
    </div>

    <div class="fld">
      <h3 id="cli">Runs on</h3>
      <div class="clis four" role="radiogroup" aria-labelledby="cli">
        <button type="button" role="radio" :aria-checked="!cli" @click="d.model = null"><b>Default</b><State tone="mute">{{ dflt ? name(dflt) : "–" }}</State></button>
        <button v-for="c in clis" :key="c.id" type="button" role="radio" :aria-checked="cli === c.id" :disabled="!c.first && cli !== c.id" @click="pickCli(c)">
          <b>{{ c.label }}</b><State v-if="c.state" :tone="c.state[0]" dot>{{ c.state[1] }}</State><State v-else tone="mute">Checking</State>
        </button>
      </div>
      <p v-if="runs && runs.status !== 'healthy'" class="hint">{{ runs.name }} isn't ready ({{ cliState(runs)[1].toLowerCase() }}), so jobs for this skill fail until it is. <Go class="link" to="/settings">Fix it in Settings</Go></p>
    </div>

    <div class="two">
      <div class="fld">
        <label class="h" for="mdl">Model</label>
        <select v-if="d.model" id="mdl" v-model="d.model" class="w-full">
          <option v-if="!own.some((m) => m.id === d.model)" :value="d.model">{{ name(d.model) }}</option>
          <option v-for="m in own" :key="m.id" :value="m.id">{{ plainModel(m, m.id) }}</option>
        </select>
        <template v-else><select id="mdl" class="w-full" disabled><option>{{ dflt ? name(dflt) : "Default" }}</option></select><p class="hint">The default for new jobs. Change it in Settings.</p></template>
      </div>
      <div class="fld">
        <label class="h" for="aut">Before acting</label>
        <select id="aut" v-model="d.autonomy" class="w-full"><option v-for="[v, l] in ACTING" :key="v" :value="v">{{ l }}</option></select>
        <p class="hint">{{ ACTING.find(([v]) => v === d.autonomy)?.[2] }}</p>
      </div>
    </div>

    <div class="opt"><Switch :on="d.auto_mode" aria-label="Run commands without asking" @set="d.auto_mode = $event" /><div><b>Run commands without asking</b><p>Reading key files (.ssh, .env) still asks, and sudo is never used.</p></div></div>
    <div v-if="runsOn !== 'opencode'" class="opt"><Switch :on="d.native_tools" aria-label="Let the CLI use its own tools" @set="d.native_tools = $event" /><div><b>Let the CLI use its own tools</b><p>It may also read files, run commands and search the web by itself. Each use asks first, unless commands run without asking.</p></div></div>

    <div v-if="bot && !master" class="mt-6"><Sure class="btn no" icon="trash" ask="Delete this skill and its chats?" :run="remove">Delete skill</Sure></div>
  </div>
</template>
