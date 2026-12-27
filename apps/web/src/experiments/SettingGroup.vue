<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';

/** A group of settings: a card of its own, or folded to its name inside another card. */
defineProps<{ title: string; folded?: boolean }>();
</script>

<template>
  <details v-if="folded">
    <summary>{{ title }}</summary>
    <slot />
  </details>
  <AppCard v-else :title><slot /></AppCard>
</template>
