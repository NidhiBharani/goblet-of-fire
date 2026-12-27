<script setup lang="ts">
import AppCard from './AppCard.vue';

/** An empty collection: what would be here, and the action that fills it. */
defineProps<{ title: string }>();
</script>
<template>
  <AppCard :title="title">
    <p v-if="$slots.default" class="muted"><slot /></p>
    <div v-if="$slots.actions" class="page-actions"><slot name="actions" /></div>
  </AppCard>
</template>
