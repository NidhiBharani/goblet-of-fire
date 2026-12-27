<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import type { SettingsReview } from '@goblet/api/plan-settings';

/** What a reader has to know of how the locked plan was set: what is looser, and what differs. */
defineProps<{
  limitations: SettingsReview['limitations'];
  overrides: SettingsReview['overrides'];
}>();
</script>

<template>
  <section class="card stack" aria-labelledby="conditions">
    <h2 id="conditions">Analysis conditions</h2>
    <p v-if="overrides.length === 0">This experiment ran on the defaults.</p>
    <template v-if="limitations.length > 0">
      <h3>Limitations</h3>
      <ul>
        <li v-for="limitation in limitations" :key="limitation">
          <TrialsLink>{{ limitation }}</TrialsLink>
        </li>
      </ul>
    </template>
    <template v-if="overrides.length > 0">
      <h3>Changed from the defaults</h3>
      <dl class="values">
        <template v-for="one in overrides" :key="one.setting">
          <dt>{{ one.name }}</dt>
          <dd>
            <TrialsLink>{{ one.value }}, default {{ one.default }}</TrialsLink>
          </dd>
        </template>
      </dl>
    </template>
  </section>
</template>

<style scoped>
h3 {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  font-weight: 500;
}

ul {
  margin: 0;
  padding-left: 16px;
}

li + li {
  margin-top: 4px;
}
</style>
