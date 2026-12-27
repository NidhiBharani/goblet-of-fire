<script setup lang="ts">
import type { SettingsReview } from '@goblet/api/plan-settings';

/** Every setting that differs from its default. */
defineProps<{
  overrides: Pick<SettingsReview['overrides'][number], 'name' | 'default' | 'value'>[];
  trials?: import('vue-router').RouteLocationRaw;
}>();
</script>

<template>
  <section class="card stack" aria-labelledby="overrides">
    <h2 id="overrides">Overrides</h2>
    <p v-if="overrides.length === 0" class="muted">Every setting has its default.</p>
    <dl v-else class="values">
      <template v-for="one in overrides" :key="one.name">
        <dt>{{ one.name }}</dt>
        <dd>
          <RouterLink v-if="trials" class="link" :to="trials"
            >{{ one.value }}, was {{ one.default }}</RouterLink
          ><template v-else>{{ one.value }}, was {{ one.default }}</template>
        </dd>
      </template>
    </dl>
  </section>
</template>

<style scoped>
.values {
  grid-template-columns: 160px minmax(0, 1fr);
}
</style>
