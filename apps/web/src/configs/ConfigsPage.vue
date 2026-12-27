<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import { configListSchema } from '@goblet/api/config';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';

const props = defineProps<{ projectId: string }>();
const { data: configs, failure } = useAnswer(
  () => `/projects/${props.projectId}/configs`,
  configListSchema,
);
</script>

<template>
  <PageHead title="Configs">
    <span class="muted">A config combines one harness, one model and its settings.</span>
  </PageHead>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!configs" />
  <EmptyState v-if="configs?.length === 0" title="No configs yet" />
  <section v-else-if="configs" class="card">
    <DataTable :min-width="520">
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
    </DataTable>
  </section>
</template>
