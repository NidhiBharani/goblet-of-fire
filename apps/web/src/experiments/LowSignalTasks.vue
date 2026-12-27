<script setup lang="ts">
import { lowSignalTasksSchema } from '@goblet/api/insight';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string; address: string }>();
const session = useSession();
const { data, failure } = useAnswer(
  () => props.address + '/low-signal-tasks',
  lowSignalTasksSchema,
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <AppCard v-else-if="data?.length" title="Low-signal tasks">
    <p class="muted">
      Every config had the same result on all scored trials{{
        address === '/projects/' + projectId ? ' in each task’s latest completed experiment' : ''
      }}.
    </p>
    <DataTable :max-rows="6"
      ><thead>
        <tr>
          <th>Task</th>
          <th>Result</th>
          <th class="number">Scored trials</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in data" :key="t.taskVersionId">
          <td>
            <RouterLink
              v-if="address !== '/projects/' + projectId && holds(session, 'task.view', projectId)"
              class="name"
              :to="{ name: 'task', params: { projectId, versionId: t.taskVersionId } }"
              >{{ t.name }}</RouterLink><template v-else>{{ t.name }}</template>
          </td>
          <td>Always {{ t.always }}</td>
          <td class="number">{{ t.scoredTrials }}</td>
        </tr>
      </tbody></DataTable
    >
  </AppCard>
</template>
