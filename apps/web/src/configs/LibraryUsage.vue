<script setup lang="ts">
import { libraryUsageSchema } from '@goblet/api/project';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionName, counted, inWords } from '../ui/words';
import type { LibraryKind } from './library-actions';

const props = defineProps<{ projectId: string; kind: LibraryKind; versionId: string }>();
const project = '/projects/' + props.projectId;
const { data, failure, retry } = useAnswer(
  () => project + '/library/' + props.kind + '/' + props.versionId + '/usage',
  libraryUsageSchema,
);
</script>
<template>
  <h3>Version usage</h3>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <p class="muted">
      {{ counted(data.harnesses.length, 'harness config version') }} ·
      {{ counted(data.deployments.length, 'deployment') }} ·
      {{ counted(data.experiments.length, 'experiment') }} · {{ counted(data.trials, 'trial') }}
    </p>
    <ul
      v-if="data.harnesses.length || data.deployments.length || data.experiments.length"
      class="rows"
    >
      <li v-for="h in data.harnesses" :key="h.versionId" class="split">
        <RouterLink
          class="name"
          :to="project + '/harness-configs/' + h.configId + '/' + h.versionId"
          >{{ configVersionName(h) }}</RouterLink
        >
        <span class="muted">{{ h.archived ? 'Archived harness config' : 'Harness config' }}</span>
      </li>
      <li v-for="d in data.deployments" :key="d.id" class="split">
        <RouterLink
          class="name"
          :to="{ path: project + '/' + d.channel + '-deployments', query: { deployment: d.id } }"
          >{{ d.name }}</RouterLink
        >
        <span class="muted"
          >{{ d.channel === 'api' ? 'API' : 'Chat' }} ·
          {{ d.current ? (d.enabled ? 'Live' : 'Disabled') : 'Previous' }}</span
        >
      </li>
      <li v-for="e in data.experiments" :key="e.id" class="split">
        <RouterLink class="name" :to="project + '/experiments/' + e.id">{{ e.name }}</RouterLink>
        <span class="muted">Experiment · {{ inWords(e.state) }}</span>
      </li>
    </ul>
  </template>
</template>
