<script setup lang="ts">
import type { TaskResults } from '@goblet/api/results';
import { computed } from 'vue';
import { showCount, showDuration } from '../trials/trace-figures';
import ConfigName from '../ui/ConfigName.vue';
import { configVersionName, counted } from '../ui/words';
import type { PlanLabels } from './plan-labels';
import { dollars } from './result-figures';

const props = defineProps<{
  name: string;
  configs: TaskResults[number]['configs'];
  leavesOut: boolean;
  labels: PlanLabels;
}>();
const rows = computed(() =>
  props.configs.flatMap((side) => {
    const figures = props.leavesOut ? side.leftOut : side.countedAsFailures;
    // Older demo recordings only have the trial list.
    if (!figures || !side.config) return [];
    const name = side.config.modelConfigVersionId
      ? side.config.name
      : configVersionName(side.config);
    const label = props.labels.name(side.configVersionId);
    return [
      {
        ...figures,
        id: side.configVersionId,
        name,
        label: name === label ? null : label,
        profile: side.profile && configVersionName(side.profile),
        trials: side.trials.length,
      },
    ];
  }),
);
const withProfiles = computed(() => rows.value.some((r) => r.profile));
const trials = computed(() => rows.value.reduce((sum, row) => sum + row.trials, 0));
</script>

<template>
  <div v-if="rows.length" class="stack">
    <p>
      <b>{{ counted(rows.length, 'config') }} · {{ counted(trials, 'trial') }}</b>
      <span class="muted"> · Totals include the final attempt of each scored trial.</span>
    </p>
    <table :aria-label="'Configs for ' + name">
      <thead>
        <tr>
          <th scope="col">Config</th>
          <th v-if="withProfiles" scope="col">Profile</th>
          <th scope="col" class="number">Passed / scored</th>
          <th scope="col" class="number">Not scored</th>
          <th scope="col" class="number">Time</th>
          <th scope="col" class="number">Tokens</th>
          <th scope="col" class="number">Cost</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <th scope="row">
            <ConfigName :name="row.name" :place="labels.place(row.id)" />
            <p v-if="row.label" class="muted">{{ row.label }}</p>
          </th>
          <td v-if="withProfiles">{{ row.profile }}</td>
          <td class="number">{{ row.passed }} of {{ row.scored }}</td>
          <td class="number">{{ row.notScored }}</td>
          <td class="number">{{ row.durationMs === null ? '—' : showDuration(row.durationMs) }}</td>
          <td class="number">
            {{ row.scored ? (row.tokens === null ? 'Unknown' : showCount(row.tokens)) : '—' }}
          </td>
          <td class="number">{{ row.scored ? dollars(row.costUsd) : '—' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
