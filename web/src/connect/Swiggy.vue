<script setup lang="ts">
import { computed } from "vue";
import { api } from "../api";
import { attempt, store } from "../store";
import Sure from "../ui/Sure.vue";
import SignIn from "./SignIn.vue";
const emit = defineEmits<{ done: [] }>();
const on = computed(() => store.integrations?.find((i) => i.id === "swiggy")?.status === "connected");
const leave = () => attempt(api("/swiggy/connect", "DELETE")).then(() => emit("done"));
</script>
<template>
  <Sure v-if="on" class="btn s" ask="Disconnect it?" :run="leave">Disconnect Swiggy</Sure>
  <SignIn v-else path="swiggy" name="Swiggy" host="localhost" @done="$emit('done')" />
</template>
