<script setup lang="ts">
import { projectBudgetSchema, type Budget } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed, ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMonth } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import LoadingState from '../ui/LoadingState.vue';
import { counted, inWords } from '../ui/words';

/** What the project may spend in a month, and what it went on. */
const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/budget';
const {
  data: budget,
  failure: readFailure,
  readAgain,
  retry,
} = useAnswer(path, projectBudgetSchema);
const { run, busy, failure, notice } = useAction();
const amount = ref<number | ''>('');
watch(
  () => budget.value?.amountUsd,
  (n) => {
    amount.value = n ?? '';
  },
  { immediate: true },
);
function save() {
  return run(async () => {
    await callApi('PUT', path(), {
      answer: projectBudgetSchema,
      body: { amountUsd: amount.value === '' ? null : amount.value },
    });
    await readAgain();
    return 'Budget saved.';
  });
}

const share = computed(() => {
  const { amountUsd, spentUsd } = budget.value ?? {};
  if (amountUsd == null || spentUsd === undefined) return null;
  return amountUsd > 0 ? spentUsd / amountUsd : 1;
});
const names: Record<string, string> = {
  agent: 'Agents',
  judge: 'Judge calls',
  calibration: 'Judge calibration',
  rubric_test: 'Rubric tests',
  ai_review: 'AI reviews',
  failure_suggestion: 'AI failure suggestions',
  cross_check: 'Cross-checks',
  pilot_run: 'Pilot runs',
  model_test: 'Model tests',
  web_draft: 'Web drafts',
  chat: 'Chats',
  api_call: 'API calls',
};
const nameOf = (purpose: string) => names[purpose] ?? inWords(purpose);
const isUsed = (one: Budget['byPurpose'][number]) => one.spentUsd > 0 || one.unknownPriceCalls > 0;
const used = computed(() => budget.value?.byPurpose.filter(isUsed) ?? []);
const list = new Intl.ListFormat('en-GB');
const unused = computed(() =>
  list.format(
    (budget.value?.byPurpose ?? [])
      .filter((one) => !isUsed(one))
      .map(({ purpose }) => nameOf(purpose).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())),
  ),
);
</script>

<template>
  <AppCard title="Budget">
    <template v-if="budget" #aside>{{ showMonth(budget.month) }}, UTC</template>
    <ErrorNote v-if="readFailure" :retry>{{ readFailure }}</ErrorNote>
    <LoadingState v-else-if="!budget" />
    <template v-if="budget">
      <div class="usage">
        <div class="split">
          <span
            ><b class="spent">{{ sayUsd(budget.spentUsd) }}</b
            ><span class="muted">{{
              budget.amountUsd === null
                ? ' spent. No budget set'
                : ` of ${sayUsd(budget.amountUsd)} spent`
            }}</span></span
          >
          <span v-if="share !== null" class="muted">{{
            share.toLocaleString('en', { style: 'percent', maximumFractionDigits: 1 })
          }}</span>
        </div>
        <ShareBar
          v-if="share !== null"
          thin
          :share="Math.min(1, share)"
          :mark="0.8"
          :colour="share >= 1 ? 'var(--bad-solid)' : undefined"
        />
        <div v-if="budget.leftUsd !== null && budget.alertAtUsd !== null" class="split muted">
          <span>Alert at {{ sayUsd(budget.alertAtUsd) }}</span>
          <span>{{ sayUsd(budget.leftUsd) }} left</span>
        </div>
      </div>
      <form @submit.prevent="save">
        <FormField
          label="Monthly budget in dollars"
          hint="At the budget nothing new starts. Leave it empty for no budget."
        >
          <template #default="{ field }">
            <input v-bind="field" v-model.number="amount" type="number" min="0" step="any" />
          </template>
          <template #action>
            <button class="button" :disabled="busy">Save budget</button>
          </template>
        </FormField>
      </form>
      <ActionNote :failure :notice />
      <AppNote v-if="budget.unknownPriceCalls" tone="warn"
        >{{ counted(budget.unknownPriceCalls, 'call') }}
        {{ budget.unknownPriceCalls === 1 ? 'has' : 'have' }} no known price and
        {{ budget.unknownPriceCalls === 1 ? 'is' : 'are' }} not in the totals.</AppNote
      >
      <DataTable v-if="used.length">
        <thead>
          <tr>
            <th scope="col">Purpose</th>
            <th scope="col" class="number">Spent</th>
            <th scope="col" class="number">Calls of unknown price</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in used" :key="p.purpose">
            <th scope="row">{{ nameOf(p.purpose) }}</th>
            <td class="number">{{ p.spentUsd ? sayUsd(p.spentUsd) : 'Unknown' }}</td>
            <td class="number">{{ p.unknownPriceCalls.toLocaleString('en') }}</td>
          </tr>
        </tbody>
      </DataTable>
      <p v-if="unused" class="muted">Nothing was spent on {{ unused }}.</p>
    </template>
  </AppCard>
</template>

<style scoped>
.usage {
  display: grid;
  gap: 6px;
}

.usage > .split {
  align-items: baseline;
  gap: 2px 12px;
}

.spent {
  font-size: 15px;
  line-height: 1.35;
}
</style>
