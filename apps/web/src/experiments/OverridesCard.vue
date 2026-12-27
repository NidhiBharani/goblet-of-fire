<script setup lang="ts">
import type { SettingsReview } from '@goblet/api/plan-settings';
import AppCard from '../ui/AppCard.vue';

/** Every setting that differs from its default. */
defineProps<{ overrides: SettingsReview['overrides'] }>();
</script>

<template>
  <AppCard title="Overrides">
    <p v-if="overrides.length === 0" class="muted">Every setting has its default.</p>
    <dl v-else class="values">
      <template v-for="one in overrides" :key="one.setting">
        <dt>{{ one.name }}</dt>
        <dd>{{ one.value }}, was {{ one.default }}</dd>
      </template>
    </dl>
  </AppCard>
</template>

<style scoped>
.values {
  --label-width: 130px;
}
</style>
