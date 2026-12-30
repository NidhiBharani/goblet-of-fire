<script setup lang="ts">
import { counted } from '../ui/words';
import TableDetails from '../ui/TableDetails.vue';
import type { ExperimentAnswer } from '@goblet/api/experiment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import VerdictBadge from './VerdictBadge.vue';

/** The attempts at the same question before this one, with what each recorded. */
defineProps<{ projectId: string; earlier: ExperimentAnswer['earlierExperiments'] }>();
const { query } = useAwaitingDiagnosis();
</script>
<template>
  <AppCard v-if="earlier.length" title="Earlier experiments">
    <DataTable>
      <thead>
        <tr>
          <th scope="col">Experiment</th>
          <th scope="col">Recorded accuracy</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="one in earlier" :key="one.id">
          <th scope="row">
            <RouterLink
              class="name"
              :to="{
                name: 'experiment-results',
                params: { projectId, experimentId: one.id },
                query,
              }"
              >{{ one.name }}</RouterLink
            >
          </th>
          <td>
            <TableDetails
              :fold="one.verdicts.length > 1"
              :summary="counted(one.verdicts.length, 'comparison')"
              ><dl v-if="one.verdicts.length">
                <template v-for="v in one.verdicts" :key="v.referenceId + '/' + v.configVersionId">
                  <dt>{{ v.label }}</dt>
                  <dd><VerdictBadge :verdict="v.verdict" :points="v.points">—</VerdictBadge></dd>
                </template>
              </dl>
              <span v-else class="muted">No verdict</span></TableDetails
            >
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>

<style scoped>
dl {
  display: grid;
  grid-template-columns: fit-content(60%) auto;
  justify-content: start;
  gap: 4px 12px;
  margin: 0;
}

dd {
  margin: 0;
}
</style>
