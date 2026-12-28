<script setup lang="ts">
import { lowSignalTasksSchema } from '@goblet/api/insight';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { counted } from '../ui/words';

/** The tasks on which every config did the same, in one experiment or in the whole library. */
const props = defineProps<{ projectId: string; experimentId?: string }>();
const session = useSession();
const { data, failure, retry } = useAnswer(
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
  <ErrorNote v-if="failure" :retry>Low-signal tasks could not be read. {{ failure }}</ErrorNote>
  <AppCard v-else-if="data?.length" title="Low-signal tasks">
    <template #aside>{{ data.length }}</template>
    <p class="muted">
      Every config had the same result on all scored trials{{
        experimentId ? '' : ' of the latest experiment with the task'
      }}, so these tasks cannot tell configs apart. Make them harder, or keep them as a guard
      against regressions.
    </p>
    <!-- The library shows it in a narrow column, so there a result and its evidence share a cell. -->
    <DataTable v-if="!experimentId" class="library" :max-rows="6">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in data" :key="t.taskVersionId">
          <th scope="row">
            <RouterLink
              v-if="mayOpen"
              class="name"
              :to="{ name: 'task', params: { projectId, versionId: t.taskVersionId } }"
              >{{ t.name }}</RouterLink><template v-else>{{ t.name }}</template>
          </th>
          <td>
            Always {{ t.always }}
            <div>
              <RouterLink
                class="link"
                :to="{
                  name: 'experiment-results',
                  params: { projectId, experimentId: t.experimentId },
                }"
                >{{ counted(t.scoredTrials, 'scored trial') }}</RouterLink
              >
            </div>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <DataTable v-else :max-rows="8">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Result</th>
          <th scope="col" class="number">Scored trials</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in data" :key="t.taskVersionId">
          <th scope="row">
            <RouterLink
              v-if="mayOpen"
              class="name"
              :to="{ name: 'task', params: { projectId, versionId: t.taskVersionId } }"
              >{{ t.name }}</RouterLink><template v-else>{{ t.name }}</template>
          </th>
          <td>Always {{ t.always }}</td>
          <td class="number">{{ t.scoredTrials }}</td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>

<style scoped>
/* A task's name takes two lines here, beside a result and its evidence on one each. */
.library {
  --lines: 2;
}

.library :is(th, td) {
  vertical-align: top;
}

.library td {
  white-space: nowrap;
}
</style>
