<script setup lang="ts">
import { configVersionSchema } from '@goblet/api/config';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: config, failure } = useAnswer(
  () => `/projects/${props.projectId}/config-versions/${props.versionId}`,
  configVersionSchema,
);

function shown(value: string | number | null): string {
  if (value === null) return 'Model default';
  return typeof value === 'number' ? value.toLocaleString('en') : value;
}

const settings = computed(() => {
  if (!config.value) return [];
  const { temperature, thinkingEffort, maxOutputTokens, stepBudget, tokenBudget } =
    config.value.settings;
  return [
    { name: 'Temperature', value: shown(temperature) },
    { name: 'Thinking effort', value: shown(thinkingEffort) },
    { name: 'Max output tokens', value: shown(maxOutputTokens) },
    { name: 'Step budget', value: shown(stepBudget) },
    { name: 'Token budget', value: shown(tokenBudget) },
  ];
});
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-if="config">
    <header>
      <p class="crumb">
        <RouterLink :to="`/projects/${projectId}/configs`">Configs</RouterLink> / {{ config.name }}
      </p>
      <div class="page-title">
        <h1>{{ config.name }}</h1>
        <span class="muted">Version {{ config.number }}. {{ config.note }}.</span>
      </div>
    </header>
    <div class="columns">
      <section class="card stack" aria-labelledby="runs-on">
        <h2 id="runs-on">Harness and model</h2>
        <dl class="values">
          <dt>Harness</dt>
          <dd>{{ config.harness.name }}</dd>
          <dt>Harness version</dt>
          <dd>{{ config.harness.version }}</dd>
          <dt>Model</dt>
          <dd>{{ config.model }}</dd>
        </dl>
      </section>
      <section class="card stack" aria-labelledby="settings">
        <h2 id="settings">Settings</h2>
        <dl class="values">
          <template v-for="{ name, value } in settings" :key="name">
            <dt>{{ name }}</dt>
            <dd>{{ value }}</dd>
          </template>
        </dl>
      </section>
    </div>
  </template>
</template>
