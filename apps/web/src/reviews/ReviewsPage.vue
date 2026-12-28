<script setup lang="ts">
import { summarySchema } from '@goblet/api/reviews';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import { modes } from '../tasks/modes';
import { reviewState } from '../tasks/states';
import StateTag from '../tasks/StateTag.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/reviews';
const { data, failure, retry } = useAnswer(path, summarySchema.array(), () => 10000);
</script>
<template>
  <PageHead title="Reviews" />
  <ErrorNote v-if="failure" what="Reviews" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <EmptyState v-if="!data.some((r) => r.mine)" title="No open reviews assigned"
      >A task appears here when its author sends it to you.</EmptyState
    >
    <template v-for="mine in [true, false]" :key="String(mine)">
      <AppCard
        v-if="data.some((r) => r.mine === mine)"
        :title="mine ? 'Assigned to me' : 'My tasks'"
      >
        <DataTable :min-width="640"
          ><thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Review mode</th>
              <th scope="col">{{ mine ? 'Author' : 'Reviewer' }}</th>
              <th scope="col">Assigned</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in data.filter((row) => row.mine === mine)" :key="r.id">
              <th scope="row">
                <div class="muted">
                  {{ r.taskSetName }} / <span class="mono">{{ r.key }}</span>, version
                  {{ r.number }}
                </div>
                <RouterLink class="name" :to="path() + '/' + r.id">{{ r.name }}</RouterLink>
              </th>
              <td>{{ modes[r.mode] }}</td>
              <td>{{ mine ? r.author : (r.reviewer ?? 'AI') }}</td>
              <td>{{ showMoment(r.assignedAt) }}</td>
              <td><StateTag :state="reviewState(r)" /></td>
            </tr></tbody
        ></DataTable>
      </AppCard> </template
  ></template>
</template>
