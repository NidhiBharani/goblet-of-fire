<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import { computed } from 'vue';
import { showCost, showCount } from './trace-figures';

/** What the model calls of a trial add up to, and of each attempt when it was tried again. */
const props = defineProps<{ trial: TrialAnswer }>();

const rows = computed(() => {
  const { attempts, totals } = props.trial;
  const ofAttempts = attempts.map(({ number, totals }, index) => ({
    name: `Attempt ${String(number)}${index === attempts.length - 1 ? ', last' : ''}`,
    totals,
  }));
  return [...(attempts.length > 1 ? ofAttempts : []), { name: 'Trial', totals }].map(
    ({ name, totals: { modelCalls, inputTokens, outputTokens, costUsd } }) => ({
      name,
      figures: [
        showCount(modelCalls),
        inputTokens === null ? 'Unknown' : showCount(inputTokens),
        outputTokens === null ? 'Unknown' : showCount(outputTokens),
        costUsd === null ? 'Unknown' : showCost(costUsd),
      ],
    }),
  );
});
</script>

<template>
  <section class="card stack" aria-labelledby="model-calls">
    <h2 id="model-calls">Model calls</h2>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <td></td>
            <th scope="col">Calls</th>
            <th scope="col">Tokens in</th>
            <th scope="col">Tokens out</th>
            <th scope="col">Cost</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ name, figures } in rows" :key="name">
            <th scope="row">{{ name }}</th>
            <td v-for="(figure, index) in figures" :key="index">{{ figure }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
/* Five columns do not always fit the narrow column of the page. */
.scroll {
  overflow-x: auto;
}

th,
td {
  padding-left: 8px;
  padding-right: 0;
  text-align: right;
}

th:first-child {
  text-align: left;
}

thead td {
  border-bottom: 1px solid var(--border);
}
</style>
