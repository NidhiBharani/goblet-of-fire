<script setup lang="ts">
import { settingNames, type ConfigVersionAnswer } from '@goblet/api/config';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { fields } from '../configs/options';
import { shown, useCoverage } from '../configs/coverage';
import AppCard from '../ui/AppCard.vue';
import { harnessBuild } from '../ui/words';
import BaselineDifference from './BaselineDifference.vue';
import ConfigGrid from './ConfigGrid.vue';

/** The settings of the configs of an experiment side by side, to read. What differs is bold. The slot says why there are none. */
const props = defineProps<{
  projectId: string;
  configs: {
    id: string;
    label: string;
    name: string;
    version: ConfigVersionAnswer;
    comparison: PlannedComparison | undefined;
  }[];
}>();
const { data: coverage } = useCoverage(props.projectId);

const differs = (
  comparison: PlannedComparison | undefined,
  ...parts: PlannedComparison['differences']
) => parts.some((part) => comparison?.differences.includes(part));
</script>

<template>
  <AppCard title="Configs under test">
    <p v-if="!configs.length" class="muted"><slot /></p>
    <ConfigGrid v-else :columns="configs">
      <tr>
        <th scope="row">Harness</th>
        <td
          v-for="{ id, version, comparison } in configs"
          :key="id"
          :class="{ changed: differs(comparison, 'harness', 'harnessVersion') }"
        >
          {{ harnessBuild(version.harness) }}
        </td>
      </tr>
      <tr>
        <th scope="row">Model</th>
        <td
          v-for="{ id, version, comparison } in configs"
          :key="id"
          :class="{ changed: differs(comparison, 'model') }"
        >
          {{ version.model }}
        </td>
      </tr>
      <tr v-for="field in fields" :key="field">
        <th scope="row">{{ settingNames[field] }}</th>
        <td
          v-for="{ id, version, comparison } in configs"
          :key="id"
          :class="{ changed: differs(comparison, field) }"
        >
          {{ shown(field, version.settings[field], coverage?.profiles ?? []) }}
        </td>
      </tr>
      <tr>
        <th scope="row">Changed from baseline</th>
        <td v-for="({ id, comparison }, place) in configs" :key="id">
          <span v-if="place === 0 && !comparison" class="muted">Baseline</span>
          <BaselineDifference v-else-if="comparison" :comparison="comparison" />
        </td>
      </tr>
    </ConfigGrid>
  </AppCard>
</template>

<style scoped>
.changed {
  font-weight: 600;
}
</style>
