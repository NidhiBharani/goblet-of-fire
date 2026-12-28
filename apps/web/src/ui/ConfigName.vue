<script setup lang="ts">
import { configColour } from './config-colour';

/** A config of an experiment, marked with the colour its charts use. */
defineProps<{ name: string; /** 0 is the baseline. */ place: number }>();
</script>

<template>
  <span class="config"
    ><i :style="{ background: configColour(place) }" aria-hidden="true"></i
    ><slot>{{ name }}</slot></span
  >
</template>

<style scoped>
/* It shares its line with the words around it, so its text sets the baseline, not the mark. */
.config {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
}

i {
  flex: none;
  align-self: center;
  width: 9px;
  height: 9px;
  border-radius: 2px;
}
</style>
