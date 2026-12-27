<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import { crossCheckSchema } from '@goblet/api/cross-check';
import { configPartNames } from '@goblet/api/config-difference';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { trialResults, trialStates } from './trial-results';
import { showCost } from './trace-figures';
const props = defineProps<{ projectId: string; trialId: string; crossCheckId: string }>();
const route = useRoute();
const { data: grid, failure } = useAnswer(
  () =>
    '/projects/' +
    props.projectId +
    '/trials/' +
    props.trialId +
    '/cross-checks/' +
    props.crossCheckId,
  crossCheckSchema,
  (data) =>
    data?.rows.some((row) => row.trials.some((t) => !t.result && t.state !== 'cancelled'))
      ? 2000
      : false,
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!grid" />
  <template v-else>
    <PageHead title="Cross-check">
      <template #breadcrumb
        ><RouterLink
          :to="{
            name: 'trial',
            params: { projectId, trialId },
            query: { ...route.query, check: crossCheckId },
          }"
          >Original trial</RouterLink
        >
        / Cross-check</template
      >
      {{ grid.hypothesis }}
    </PageHead>
    <AppCard title="Config comparison">
      <p>
        Started by {{ grid.startedBy.name }} · Spend
        {{ grid.spendUsd === null ? 'unknown' : showCost(grid.spendUsd) }} · Cross-check trials
        count in no verdict.
      </p>
      <EmptyState v-if="!grid.rows.length" title="No cross-check trials" />
      <DataTable v-else :min-width="520">
        <thead>
          <tr>
            <th>Config</th>
            <th>Differs in</th>
            <th v-for="i in grid.rows[0]?.trials.length ?? 0" :key="i">Trial {{ i }}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>{{ grid.original.config.name }} v{{ grid.original.config.number }}</th>
            <td>Original</td>
            <td :colspan="grid.rows[0]?.trials.length">
              <RouterLink
                class="link"
                :to="{
                  name: 'trial',
                  params: { projectId, trialId },
                  query: { ...route.query, check: crossCheckId },
                }"
                >{{
                  grid.original.result ? trialResults[grid.original.result].label : 'Original trial'
                }}</RouterLink
              >
            </td>
          </tr>
          <tr v-for="row in grid.rows" :key="row.config.versionId">
            <th>{{ row.config.name }} v{{ row.config.number }}</th>
            <td>
              {{ row.differsIn.map((part) => configPartNames[part]).join(', ') || 'No difference' }}
            </td>
            <td v-for="t in row.trials" :key="t.trialId">
              <RouterLink
                class="link"
                :to="{
                  name: 'trial',
                  params: { projectId, trialId: t.trialId },
                  query: { ...route.query, original: trialId },
                }"
                >{{
                  t.result ? trialResults[t.result].label : trialStates[t.state].label
                }}</RouterLink
              >
            </td>
          </tr>
        </tbody></DataTable
      >
      <p role="status">Grid hint · {{ grid.hint }}</p>
    </AppCard>
  </template>
</template>
