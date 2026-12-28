<script setup lang="ts">
import { configVersionName } from '../ui/words';
import AppCard from '../ui/AppCard.vue';
import { crossCheckSchema } from '@goblet/api/cross-check';
import { configPartNames } from '@goblet/api/config-difference';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import PageFailure from '../ui/PageFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import AppNote from '../ui/AppNote.vue';
import ResultBadge from './ResultBadge.vue';
import { showCost } from './trace-figures';
const props = defineProps<{ projectId: string; trialId: string; crossCheckId: string }>();
const route = useRoute();
const {
  data: grid,
  failure,
  retry,
} = useAnswer(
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
const original = computed(() => ({
  name: 'trial',
  params: { projectId: props.projectId, trialId: props.trialId },
  query: { ...route.query, check: props.crossCheckId },
}));
</script>
<template>
  <PageFailure v-if="failure" title="Cross-check" :retry
    ><template #breadcrumb><RouterLink :to="original">Original trial</RouterLink></template
    >{{ failure }}</PageFailure
  >
  <LoadingState v-else-if="!grid" />
  <template v-else>
    <PageHead title="Cross-check">
      <template #breadcrumb
        ><RouterLink :to="original">Original trial</RouterLink> / Cross-check</template
      >
      <span class="muted">{{ grid.hypothesis }}</span>
    </PageHead>
    <AppCard title="Config comparison">
      <template #aside
        >Started by {{ grid.startedBy.name }}. Spend
        {{ grid.spendUsd === null ? 'unknown' : showCost(grid.spendUsd) }}.</template
      >
      <p>Original task · {{ configVersionName(grid.task) }}</p>
      <DataTable v-if="grid.rows.length" :min-width="560">
        <thead>
          <tr>
            <th>Config</th>
            <th>Differs in</th>
            <th v-for="i in grid.rows[0]?.trials.length ?? 0" :key="i">Trial {{ i }}</th>
          </tr>
        </thead>
        <tbody>
          <tr class="original">
            <th scope="row">
              {{ grid.original.config.name }}
              <span class="muted">v{{ grid.original.config.number }}</span>
              <p class="muted">
                {{
                  grid.original.profile ? configVersionName(grid.original.profile) : 'No profile'
                }}
              </p>
            </th>
            <td class="muted">Original</td>
            <td :colspan="grid.rows[0]?.trials.length">
              <RouterLink class="outcome" :to="original"
                ><ResultBadge :result="grid.original.result" :state="grid.original.state"
              /></RouterLink>
            </td>
          </tr>
          <tr v-for="row in grid.rows" :key="row.config.versionId">
            <th scope="row">
              {{ row.config.name }} <span class="muted">v{{ row.config.number }}</span>
              <p class="muted">
                {{
                  row.trials[0]?.profile ? configVersionName(row.trials[0].profile) : 'No profile'
                }}
              </p>
            </th>
            <td>
              {{ row.differsIn.map((part) => configPartNames[part]).join(', ') || 'No difference' }}
            </td>
            <td v-for="t in row.trials" :key="t.trialId">
              <RouterLink
                class="outcome"
                :to="{
                  name: 'trial',
                  params: { projectId, trialId: t.trialId },
                  query: { ...route.query, original: trialId },
                }"
                ><ResultBadge :result="t.result" :state="t.state"
              /></RouterLink>
            </td>
          </tr></tbody
      ></DataTable>
      <p v-else class="muted">No cross-check trials.</p>
      <AppNote announce>{{ grid.hint }}</AppNote>
      <p class="muted">Cross-check trials count in no verdict.</p>
    </AppCard>
  </template>
</template>

<style scoped>
.original {
  background: var(--quiet);
}

.outcome {
  display: inline-block;
  border-radius: 5px;
}

.outcome:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
