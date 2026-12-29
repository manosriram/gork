<script setup lang="ts">
import { computed, ref, type Component } from "vue";
import Brave from "./connect/Brave.vue";
import Cards from "./connect/Cards.vue";
import Email from "./connect/Email.vue";
import Google from "./connect/Google.vue";
import Immich from "./connect/Immich.vue";
import Phone from "./connect/Phone.vue";
import Swiggy from "./connect/Swiggy.vue";
import Brain from "./Brain.vue";
import type { IconName } from "./icons";
import Memory from "./Memory.vue";
import { load, store } from "./store";
import ThisDevice from "./ThisDevice.vue";
import Head from "./ui/Head.vue";
import Icon from "./ui/Icon.vue";
import Spin from "./ui/Spin.vue";
import State from "./ui/State.vue";

const ICON: Record<string, IconName> = { google: "grid", email: "mail", immich: "photo", phone: "phone", backrest: "server", gatus: "heart", copyparty: "folder", web: "search", swiggy: "food", cards: "card" };
const FORMS: Record<string, Component | undefined> = { google: Google, email: Email, immich: Immich, web: Brave, swiggy: Swiggy, cards: Cards, phone: Phone };
const list = computed(() => store.integrations?.filter((c) => c.id !== "brain")), open = ref("");
</script>
<template>
  <Head title="Settings & CLIs" />
  <div class="scroll"><div class="setg">
    <div class="brain"><Brain /></div>
    <div>
      <section class="mb-8">
        <div class="sech"><h2>Connections</h2></div>
        <p v-if="!list" class="note flex items-center gap-2"><Spin />Checking</p>
        <div v-for="c in list" :key="c.id" class="conbox">
          <div class="con">
            <Icon :n="ICON[c.id] ?? 'globe'" />
            <div class="grow min-w-0"><b>{{ c.name }}</b><small>{{ c.detail }}</small></div>
            <State v-if="c.status !== 'off'" :tone="c.status === 'connected' ? 'teal' : 'amber'" dot>{{ c.status === "connected" ? "Connected" : "Needs a look" }}</State>
            <button v-if="FORMS[c.id]" type="button" class="btn s" :aria-expanded="open === c.id" @click="open = open === c.id ? '' : c.id">{{ open === c.id ? "Close" : c.id === "phone" ? "How to" : c.status === "off" ? "Connect" : "Manage" }}</button>
          </div>
          <div v-if="open === c.id" class="conform"><component :is="FORMS[c.id]" @done="load.integrations()" /></div>
        </div>
      </section>
      <Memory />
      <ThisDevice />
    </div>
  </div></div>
</template>
