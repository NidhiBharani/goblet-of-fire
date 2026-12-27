<script setup lang="ts">
import { lowSignalTasksSchema } from '@goblet/api/insight';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';

/** The tasks on which every config did the same, in one experiment or in the whole library. */
const props = defineProps<{ projectId: string; experimentId?: string }>();
const session = useSession();
const { data, failure } = useAnswer(
  () =>
    '/projects/' +
    props.projectId +
    (props.experimentId ? '/experiments/' + props.experimentId : '') +
    '/low-signal-tasks',
  lowSignalTasksSchema,
);
const mayOpen = computed(() => holds(session.value, 'task.view', props.projectId));
</script>

<template>
  <ErrorNote v-if="failure">Low-signal tasks could not be read. {{ failure }}</ErrorNote>
  <AppCard v-else-if="data?.length" title="Low-signal tasks">
    <template #aside>{{ data.length }}</template>
    <p class="muted">
      Every config had the same result on all scored trials{{
        experimentId ? '' : ' of the latest experiment with the task'
      }}, so these tasks cannot tell configs apart. Make them harder, or keep them as a guard
      against regressions.
    </p>
    <DataTable :max-rows="8">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Result</th>
          <th scope="col" class="number">Scored trials</th>
          <th v-if="!experimentId" scope="col">Evidence</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in data" :key="t.taskVersionId">
          <th scope="row">
            <RouterLink
              v-if="mayOpen"
              class="name"
              :to="{ name: 'task', params: { projectId, versionId: t.taskVersionId } }"
              >{{ t.name }}</RouterLink
            ><template v-else>{{ t.name }}</template>
          </th>
          <td>Always {{ t.always }}</td>
          <td class="number">{{ t.scoredTrials }}</td>
          <td v-if="!experimentId">
            <RouterLink
              class="link"
              :to="{
                name: 'experiment-results',
                params: { projectId, experimentId: t.experimentId },
              }"
              >Results</RouterLink
            >
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
