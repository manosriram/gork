<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { api } from "./api";
import BrowserView from "./BrowserView.vue";
import Ask from "./cards/Ask.vue";
import Reply from "./cards/Reply.vue";
import Writing from "./cards/Writing.vue";
import You from "./cards/You.vue";
import { chatOf, erase, older, reading, refresh, secret, send } from "./chats";
import Composer from "./Composer.vue";
import Details from "./Details.vue";
import { go } from "./route";
import { attempt, load, store } from "./store";
import type { BrowserTab, Draft, JobState } from "./types";
import type { Tone } from "./ui";
import Face from "./ui/Face.vue";
import { vFocus } from "./ui/focus";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import State from "./ui/State.vue";
import Sure from "./ui/Sure.vue";
import { day, daysAgo, runAsk, utc } from "./util";

const { id } = defineProps<{ id: number }>(); // one page per job: App keys it by the id
const STATE: Record<JobState, [Tone, string]> = { waiting: ["amber", "Needs you"], working: ["teal", "Working"], failed: ["rose", "Didn't finish"], done: ["mute", "Done"] };

const chat = computed(() => chatOf(id)), messages = computed(() => chat.value.messages ?? []);
const listed = computed(() => store.jobs?.find((j) => j.id === id)), info = computed(() => listed.value ?? chat.value.info);
const family = computed(() => [id, ...(info.value?.helpers.map((h) => h.id) ?? []), ...(chat.value.live?.handed.map((d) => d.conversation_id) ?? [])]);
const asks = computed(() => store.approvals.filter((a) => family.value.includes(a.conversation_id)));
const incognito = computed(() => chat.value.info?.incognito || secret.has(id));
const going = (s?: JobState) => s === "working" || s === "waiting";
const busy = computed(() => !!chat.value.live || going(info.value?.state));

if (!reading(id)) void refresh(id);
// Another device wrote here, or a repeat ran in this chat.
watch(() => (listed.value ? `${listed.value.last_at} ${going(listed.value.state)}` : ""), (now, was) => { if (now && was && !reading(id)) void refresh(id); });
const bye = () => erase(id, true);
addEventListener("pagehide", bye);
onUnmounted(() => { removeEventListener("pagehide", bye); erase(id); });

// The browser tabs this job has open.
const tabs = ref<BrowserTab[]>([]), viewing = ref<number | null>(null);
const lookTabs = () => void api<BrowserTab[]>("/browser").then((t) => (tabs.value = t), () => {});
watch(busy, (on, _, cleanup) => {
  lookTabs();
  if (!on) return;
  const t = setInterval(lookTabs, 4000);
  cleanup(() => clearInterval(t));
}, { immediate: true });
const mine = computed(() => tabs.value.filter((t) => family.value.includes(t.conversation_id)));

// Stay at the bottom while it's the bottom you're reading; loading older messages keeps your place.
const log = useTemplateRef("log");
let stick = true, top: number | undefined, height = 0;
const settle = () => {
  const el = log.value, first = messages.value[0]?.id;
  if (!el) return;
  if (top && first && first < top) el.scrollTop += el.scrollHeight - height;
  else if (stick) el.scrollTop = el.scrollHeight;
  top = first, height = el.scrollHeight;
};
watch([chat, () => asks.value.length], settle, { flush: "post" });
onMounted(settle);
const scrolled = () => { const el = log.value!; stick = el.scrollHeight - el.scrollTop - el.clientHeight < 60; };

const say = (d: Pick<Draft, "content" | "files">) => { stick = true; return attempt(send(id, d)); };
const lastAsk = computed(() => messages.value.findLast((m) => m.role === "user" && !runAsk(m.content)));
const again = () => void say({ content: lastAsk.value!.content, files: lastAsk.value!.files ?? [] });
const stop = () => void attempt(api(`/conversations/${id}/stop`, "POST"));

const rows = computed(() => {
  let prev = "";
  return messages.value.map((m) => { const d = day(utc(m.created_at)), split = d === prev ? "" : d; prev = d; return { m, split }; });
});
// A sent message shows at once, and only once: the saved one takes over when the page of messages has it.
const unsaved = computed(() => {
  const user = chat.value.live?.user, last = messages.value.at(-1);
  return last?.role === "user" && last.content === user?.content ? undefined : user;
});
const newDay = computed(() => !messages.value.length || daysAgo(utc(messages.value.at(-1)!.created_at)) > 0);
const shows = computed(() => STATE[asks.value.length ? "waiting" : chat.value.live ? "working" : chat.value.error ? "failed" : info.value?.state ?? "done"]);
const title = computed(() => (info.value?.title && info.value.title !== "New chat" ? info.value.title : chat.value.live?.user?.content.split("\n")[0].slice(0, 60) || "New job"));
const via = computed(() => (info.value?.bot_id && info.value.bot_id !== "gork" ? info.value.bot_id : chat.value.live?.handed.at(-1)?.bot ?? messages.value.findLast((m) => m.delegations?.length)?.delegations?.at(-1)?.bot));
const bot = computed(() => store.bots?.find((b) => b.id === via.value));

const details = ref(innerWidth > 1100), name = ref<string | null>(null);
const rename = async () => {
  const t = name.value?.trim();
  name.value = null;
  if (t && t !== title.value && (await attempt(api(`/conversations/${id}`, "PATCH", { title: t })))) await load.jobs(), void refresh(id);
};
const remove = async () => { if (await attempt(api(`/conversations/${id}?ordinary=1`, "DELETE"))) go("/"), void load.jobs(); };
</script>
<template>
  <template v-if="chat.gone">
    <Head title="Job" />
    <div class="scroll"><div class="home"><Face :size="68" mood="incognito" /><h2 class="mt-5 text-xl font-semibold">This job is gone</h2><p class="mb-4 text-ink2">It was deleted, or it was incognito and got erased.</p><button type="button" class="btn pri" @click="go('/')">New job</button></div></div>
  </template>
  <template v-else>
    <Head>
      <template #title><input v-if="name !== null" v-model="name" v-focus class="in rename" aria-label="Job name" maxlength="60" @blur="rename" @keydown.enter="rename" @keydown.esc="name = null" /><template v-else>{{ title }}</template></template>
      <span v-if="bot" class="at hide">@{{ bot.name }}</span>
      <State v-if="incognito" tone="mute" pill><Icon n="ghost" />Incognito</State>
      <State :tone="shows[0]" pill>{{ shows[1] }}</State>
      <span class="grow" />
      <button v-if="mine.length" type="button" class="btn" aria-label="Browser" :aria-pressed="viewing !== null" @click="viewing = viewing === null ? mine[0].conversation_id : null"><Icon n="globe" /><span class="hide">Browser</span></button>
      <button type="button" class="btn" aria-label="Details" :aria-pressed="details" @click="details = !details"><Icon n="panel" /><span class="hide">Details</span></button>
    </Head>
    <div class="chatwrap">
      <div class="chat">
        <div ref="log" class="scroll" @scroll.passive="scrolled">
          <div class="log">
            <button v-if="chat.more" type="button" class="btn s mx-auto mb-3" @click="attempt(older(id))">Earlier messages</button>
            <p v-if="!chat.messages && !chat.live && !chat.error" class="note flex items-center gap-2"><Spin />Loading</p>
            <div v-for="{ m, split } in rows" :key="m.id">
              <div v-if="split" class="day">{{ split }}</div>
              <You v-if="m.role === 'user'" :m="m" /><Reply v-else :m="m" :can-retry="!busy && !!lastAsk" @retry="again" />
            </div>
            <template v-if="unsaved"><div v-if="newDay" class="day">Today</div><You :m="unsaved" /></template>
            <Writing v-if="chat.live" :l="chat.live" :asks="asks" @browser="viewing = $event" />
            <template v-else><div v-for="a in asks" :key="a.id" class="msg"><Face :size="36" mood="waiting" /><div class="grow min-w-0"><div class="who"><b>Gork</b></div><Ask :a="a" @browser="viewing = $event" /></div></div></template>
            <div v-if="chat.error" class="oops" role="alert"><Icon n="warn" /><span class="grow">{{ chat.error }}</span><button v-if="lastAsk && !busy" type="button" class="btn s" @click="again">Try again</button></div>
          </div>
        </div>
        <div class="dock"><Composer where="job" placeholder="Reply, or type @ to pick a skill" :incognito="incognito" :send="say" :busy="busy" @stop="stop" /></div>
      </div>
      <BrowserView v-if="viewing !== null" :id="viewing" :key="viewing" @close="viewing = null" />
      <Details v-else-if="details" :chat="chat" :asks="asks" :bot-id="via ?? 'gork'" @close="details = false">
        <section v-if="!incognito && info" class="flex flex-wrap gap-2">
          <button type="button" class="btn s" @click="name = title"><Icon n="pen" />Rename</button>
          <Sure class="btn s" icon="trash" ask="Delete it?" :run="remove">Delete</Sure>
        </section>
      </Details>
    </div>
  </template>
</template>
