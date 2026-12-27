<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { configSettingsSchema, configVersionSchema, settingNames } from '@goblet/api/config';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: config, failure } = useAnswer(
  () => `/projects/${props.projectId}/config-versions/${props.versionId}`,
  configVersionSchema,
);

import { shown, useCoverage } from './coverage';
import { holds, useSession } from '../access/session';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
const session = useSession();
const { data } = useCoverage(props.projectId);
const path = computed(() => '/projects/' + props.projectId + '/configs/' + props.versionId);
const version = computed(() => data.value?.versions.find((v) => v.versionId === props.versionId));

const settings = computed(() => {
  if (!config.value) return [];
  const { settings } = config.value;
  return configSettingsSchema.keyof().options.map((setting) => ({
    name: settingNames[setting],
    value: shown(setting, settings[setting], data.value?.profiles ?? []),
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
      <template #actions
        ><div v-if="holds(session, 'config.edit', projectId) && version" class="page-actions">
          <StateBadge v-if="version.modelState !== 'approved'" tone="warn"
            >{{ version.model }} is {{ version.modelState }}</StateBadge
          ><RouterLink class="button primary" :to="path + '/edit'">New version</RouterLink>
        </div></template
      >
    </PageHead>
    <PageTabs label="Config"
      ><RouterLink :to="path">Settings</RouterLink
      ><RouterLink :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <StateBadge v-if="config.warning" tone="warn">{{ config.warning }}</StateBadge>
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
