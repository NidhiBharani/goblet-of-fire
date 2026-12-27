<script setup lang="ts">
import type { JudgeAgreementResult } from '@goblet/contracts';
import { computed, ref } from 'vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import CriterionName from './CriterionName.vue';

/** Every mark on which the judge and a person did not agree. */
const props = defineProps<{
  figures: JudgeAgreementResult;
  /** The person may read the replies, so a criterion is said in its own words. */
  named: boolean;
}>();
const FEW = 8;
const all = ref(false);
const shown = computed(() =>
  all.value ? props.figures.disagreements : props.figures.disagreements.slice(0, FEW),
);
const markName = (met: boolean) => (met ? 'Met' : 'Not met');
</script>

<template>
  <AppCard title="Disagreements">
    <DataTable v-if="shown.length" :min-width="560"
      ><thead>
        <tr>
          <th scope="col">Reply, criterion</th>
          <th scope="col">Human</th>
          <th scope="col">Judge</th>
          <th scope="col">Human note</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="d in shown" :key="d.number + '-' + d.id">
          <th scope="row">
            Reply {{ d.number }},
            <CriterionName v-if="named" :number="d.number" :criterion="d.id" />
            <template v-else>criterion {{ d.id }}</template>
          </th>
          <td>{{ markName(d.human) }}</td>
          <td>{{ markName(d.judge) }}</td>
          <td>{{ d.note }}</td>
        </tr>
      </tbody></DataTable
    >
    <div class="split">
      <p class="muted">
        <template v-if="shown.length < figures.disagreements.length"
          >{{ shown.length }} of {{ figures.disagreements.length }} shown. </template
        ><template v-if="figures.disagreements.length"
          >The judge was more lenient in {{ figures.lenient }} and stricter in
          {{ figures.strict }}.</template
        ><template v-else>The judge agreed with every human label.</template>
      </p>
      <button v-if="shown.length < figures.disagreements.length" class="link" @click="all = true">
        Show all
      </button>
    </div>
  </AppCard>
</template>
