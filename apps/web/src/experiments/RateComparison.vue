<script setup lang="ts">
import type { MainTasksResult } from '@goblet/contracts';
import ConfigName from '../ui/ConfigName.vue';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import { configColour } from '../ui/config-colour';
import type { PlanLabels } from './plan-labels';
import TrialsLink from './TrialsLink.vue';
import { showPercent } from './verdict-words';

/** Two pass rates on the main tasks as bars, and the change between them with its interval. */
defineProps<{
  baseline: string;
  compared: string;
  main: MainTasksResult;
  labels: PlanLabels;
  tone?: 'good' | 'bad' | 'warn' | 'neutral';
}>();
</script>

<template>
  <div class="stack">
    <h3>Pass rate, main tasks</h3>
    <dl>
      <div
        v-for="{ id, rate } in [
          { id: baseline, rate: main.baseline_pass_rate },
          { id: compared, rate: main.config_pass_rate },
        ]"
        :key="id"
      >
        <dt><ConfigName :name="labels.name(id)" :place="labels.place(id)" /></dt>
        <dd>
          <TrialsLink :filters="{ config: id, main: 'true', 'counts-as': 'scored' }">{{
            showPercent(rate)
          }}</TrialsLink>
        </dd>
        <ShareBar :share="rate" :colour="configColour(labels.place(id))" />
      </div>
    </dl>
    <h3>Change in points, with its interval</h3>
    <IntervalPlot
      :low="100 * main.interval.low"
      :high="100 * main.interval.high"
      :value="main.points"
      :tone="tone"
      :axis="{
        below: `Worse than ${labels.inSentence(baseline)}`,
        above: `Better than ${labels.inSentence(baseline)}`,
      }"
    />
  </div>
</template>

<style scoped>
h3 {
  color: var(--muted);
  font-weight: 400;
}

dl {
  display: grid;
  gap: 8px;
  margin: 0 0 6px;
}

dl > div {
  display: grid;
  grid-template-columns: minmax(96px, 130px) minmax(0, 1fr) 46px;
  align-items: center;
  gap: 10px;
}

dt {
  min-width: 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}

dd {
  grid-row: 1;
  grid-column: 3;
  margin: 0;
  font-weight: 600;
  text-align: right;
}
</style>
