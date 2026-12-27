<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import VerdictBadge from './VerdictBadge.vue';
defineProps<{ projectId: string; earlier: ExperimentAnswer['earlierExperiments'] }>();
</script>
<template>
  <AppCard v-if="earlier.length" title="Earlier experiments">
    <DataTable>
      <thead>
        <tr>
          <th>Experiment</th>
          <th>Recorded verdicts</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="one in earlier" :key="one.id">
          <th scope="row">
            <RouterLink class="link" :to="`/projects/${projectId}/experiments/${one.id}/results`">{{
              one.name
            }}</RouterLink>
          </th>
          <td>
            <div v-for="v in one.verdicts" :key="v.configVersionId" class="page-actions">
              {{ v.label }} <VerdictBadge :verdict="v.verdict" />
            </div>
            <span v-if="!one.verdicts.length">No verdict</span>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
