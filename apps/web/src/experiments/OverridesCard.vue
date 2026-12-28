<script setup lang="ts">
import type { SettingsReview } from '@goblet/api/plan-settings';
import AppCard from '../ui/AppCard.vue';
import { midSentence } from '../ui/words';

/** Every setting that differs from its default. */
defineProps<{
  overrides: Pick<SettingsReview['overrides'][number], 'name' | 'default' | 'value'>[];
}>();
</script>

<template>
  <AppCard title="Overrides">
    <p v-if="overrides.length === 0" class="muted">Every setting has its default.</p>
    <dl v-else class="values">
      <template v-for="one in overrides" :key="one.name">
        <dt>{{ one.name }}</dt>
        <dd>{{ one.value }}, was {{ midSentence(one.default) }}</dd>
      </template>
    </dl>
  </AppCard>
</template>

<style scoped>
.values {
  --label-width: 130px;
}
</style>
