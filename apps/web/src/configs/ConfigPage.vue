<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import {
  configSettingsSchema,
  configVersionSchema,
  settingNames,
  type ConfigSettings,
} from '@goblet/api/config';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: config, failure } = useAnswer(
  () => `/projects/${props.projectId}/config-versions/${props.versionId}`,
  configVersionSchema,
);

function shown(setting: keyof ConfigSettings, value: ConfigSettings[keyof ConfigSettings]): string {
  if (setting === 'tools' && value === null) return 'Harness defaults without web';
  if (value === null) return 'Model default';
  if (Array.isArray(value)) return value.join(', ').replaceAll('_', ' ') || 'None';
  if (typeof value === 'object')
    return value.mode === 'named' ? value.profileVersionId : 'Each agent’s own';
  return typeof value === 'number' ? value.toLocaleString('en') : value.replaceAll('_', ' ');
}

const settings = computed(() => {
  if (!config.value) return [];
  const { settings } = config.value;
  return configSettingsSchema.keyof().options.map((setting) => ({
    name: settingNames[setting],
    value: shown(setting, settings[setting]),
  }));
});
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!config" />
  <template v-if="config">
    <PageHead :title="config.name">
      <template #breadcrumb>
        <RouterLink :to="`/projects/${projectId}/configs`">Configs</RouterLink> / {{ config.name }}
      </template>

      <span class="muted">Version {{ config.number }}. {{ config.note }}.</span>
    </PageHead>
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
