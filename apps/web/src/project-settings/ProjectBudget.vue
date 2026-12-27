<script setup lang="ts">
import { projectBudgetSchema } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import { ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import { inWords } from '../ui/words';

const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/budget';
const { data: budget, failure: readFailure, readAgain } = useAnswer(path, projectBudgetSchema);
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
</script>
<template>
  <AppCard title="Budget">
    <template #aside>{{ budget?.month }} UTC</template>
    <ErrorNote v-if="failure || readFailure">{{ failure || readFailure }}</ErrorNote>
    <template v-if="budget">
      <div class="split">
        <b
          >{{ sayUsd(budget.spentUsd) }} spent
          <template v-if="budget.amountUsd !== null">
            of {{ sayUsd(budget.amountUsd) }}</template
          ></b
        >
        <span v-if="budget.leftUsd !== null && budget.alertAtUsd !== null"
          >{{ sayUsd(budget.leftUsd) }} left · Alert at {{ sayUsd(budget.alertAtUsd) }} (80%)</span
        >
        <span v-else>No budget set</span>
      </div>
      <ShareBar
        v-if="budget.amountUsd !== null"
        thin
        :share="budget.amountUsd ? budget.spentUsd / budget.amountUsd : 1"
        :mark="0.8"
      />
      <AppNote v-if="budget.unknownPriceCalls" tone="warn"
        >{{ budget.unknownPriceCalls }} calls have unknown prices. Totals cover priced calls
        only.</AppNote
      >
      <form class="page-actions" @submit.prevent="save">
        <FormField
          v-slot="{ field }"
          label="Monthly budget in dollars"
          hint="Leave empty for no budget."
          ><input v-bind="field" v-model.number="amount" type="number" min="0" step="any"
        /></FormField>
        <button class="button" :disabled="busy">Save budget</button>
      </form>
      <AppNote v-if="notice" announce tone="good">{{ notice }}</AppNote>
      <DataTable
        ><thead>
          <tr>
            <th>Purpose</th>
            <th class="number">Spent</th>
            <th class="number">Unpriced calls</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in budget.byPurpose" :key="p.purpose">
            <th scope="row">{{ inWords(p.purpose) }}</th>
            <td class="number">{{ sayUsd(p.spentUsd) }}</td>
            <td class="number">{{ p.unknownPriceCalls }}</td>
          </tr>
        </tbody></DataTable
      >
    </template>
  </AppCard>
</template>
