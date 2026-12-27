<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { configVersionSchema } from '@goblet/api/config';
import SettingsList from './SettingsList.vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: config, failure } = useAnswer(
  () => `/projects/${props.projectId}/config-versions/${props.versionId}`,
  configVersionSchema,
);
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
        <SettingsList :settings="config.settings" />
      </section>
    </div>
  </template>
</template>
