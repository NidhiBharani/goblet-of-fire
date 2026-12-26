<script setup lang="ts">
import { configListSchema } from '@goblet/api/config';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string }>();
const { data: configs, failure } = useAnswer(
  () => `/projects/${props.projectId}/configs`,
  configListSchema,
);
</script>

<template>
  <header class="page-title">
    <h1>Configs</h1>
    <span class="muted">A config combines one harness, one model and its settings.</span>
  </header>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <section v-if="configs" class="card scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">Config</th>
          <th scope="col">Version</th>
          <th scope="col">Harness</th>
          <th scope="col">Model</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="config in configs" :key="config.versionId">
          <th scope="row">
            <RouterLink
              class="link"
              :to="{ name: 'config', params: { projectId, versionId: config.versionId } }"
            >
              {{ config.name }}
            </RouterLink>
          </th>
          <td>{{ config.number }}</td>
          <td>{{ config.harness.name }}, {{ config.harness.version }}</td>
          <td>{{ config.model }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
table {
  min-width: 520px;
}
</style>
