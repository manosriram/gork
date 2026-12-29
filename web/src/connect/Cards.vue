<script setup lang="ts">
import { api } from "../api";
import { useForm, useLoad } from "../form";
import { attempt, toast } from "../store";
import Field from "../ui/Field.vue";
import Spin from "../ui/Spin.vue";
import Account from "./Account.vue";
import Save from "./Save.vue";

const emit = defineEmits<{ done: [] }>();
const { data: cards, look } = useLoad<{ id: number; brand: string; last4: string; label?: string }[]>("/cards");
const again = () => { look(); emit("done"); };
const { v, busy, submit } = useForm({ number: "", exp: "", cvc: "", name: "", label: "" }, (x) => api("/cards", "POST", x).then(() => (toast("Card added"), again())));
const remove = (id: number) => attempt(api(`/cards/${id}`, "DELETE")).then(again);
</script>
<template>
  <Spin v-if="!cards" />
  <form v-else class="grid gap-3" autocomplete="off" @submit.prevent="submit">
    <Account v-for="c in cards" :key="c.id" :name="`${c.brand} ending ${c.last4}`" :note="c.label" :remove="() => remove(c.id)" />
    <p>Kept encrypted on the server. The AI never sees the number, and every payment asks you first.</p>
    <Field label="Card number"><input v-model="v.number" class="in" inputmode="numeric" autocomplete="off" required /></Field>
    <div class="flex gap-3"><Field label="Expires"><input v-model="v.exp" class="in" placeholder="MM/YY" autocomplete="off" required /></Field><Field label="CVC"><input v-model="v.cvc" class="in" type="password" autocomplete="off" inputmode="numeric" required /></Field></div>
    <Field label="Name on the card"><input v-model="v.name" class="in" autocomplete="off" /></Field>
    <Field label="What you call it"><input v-model="v.label" class="in" placeholder="Everyday card" autocomplete="off" /></Field>
    <Save :busy="busy">Add card</Save>
  </form>
</template>
