<script setup lang="ts">
import { summarySchema } from '@goblet/api/reviews';
import { useAnswer } from '../api/use-answer';
import { modes } from '../tasks/modes';
import PageHead from '../ui/PageHead.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/reviews';
const { data, failure } = useAnswer(path, summarySchema.array(), () => 10000);
</script>
<template>
  <PageHead title="Reviews" />
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <EmptyState v-if="!data.some((r) => r.mine)" title="No open reviews assigned" />
    <template v-for="mine in [true, false]" :key="String(mine)">
      <AppCard
        v-if="data.some((r) => r.mine === mine)"
        :title="mine ? 'Assigned to me' : 'My tasks'"
      >
        <DataTable
          ><thead>
            <tr>
              <th>Task</th>
              <th>Version</th>
              <th>Mode</th>
              <th>Assigned</th>
              <th>Reviewer</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in data.filter((row) => row.mine === mine)" :key="r.id">
              <th scope="row">
                <RouterLink class="link" :to="path() + '/' + r.id"
                  >{{ r.key }} · {{ r.name }}</RouterLink
                >
              </th>
              <td>{{ r.number }}</td>
              <td>{{ modes[r.mode] }}</td>
              <td>{{ new Date(r.assignedAt).toLocaleString() }}</td>
              <td>{{ r.reviewer ?? 'AI' }}</td>
              <td>{{ r.state.replaceAll('_', ' ') }}</td>
            </tr>
          </tbody></DataTable
        >
      </AppCard>
    </template></template
  >
</template>
