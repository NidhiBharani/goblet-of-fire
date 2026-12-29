<script setup lang="ts">
import { settingNames, type ConfigVersionAnswer } from '@goblet/api/config';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed } from 'vue';
import { memoryModes, skillModes } from '../configs/library';
import { useMatrixResources } from './matrix';
import AppCard from '../ui/AppCard.vue';
import { configVersionName, harnessBuild, inWords } from '../ui/words';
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
const fields = [
  'temperature',
  'thinkingEffort',
  'maxOutputTokens',
  'timeoutSeconds',
  'stepBudget',
  'tokenBudget',
  'memoryMode',
  'skills',
  'tools',
] as const;
function shown(field: (typeof fields)[number], settings: ConfigVersionAnswer['settings']) {
  if (field === 'timeoutSeconds')
    return settings.timeoutSeconds?.toLocaleString('en') ?? 'Proxy default';
  if (field === 'skills') return skillModes[settings.skills];
  if (field === 'memoryMode') return memoryModes[settings.memoryMode];
  const value = settings[field];
  if (value === null) return field === 'tools' ? 'Harness defaults without web' : 'Model default';
  if (Array.isArray(value)) return value.map(inWords).join(', ') || 'None';
  if (typeof value === 'number') return value.toLocaleString('en', { maximumFractionDigits: 10 });
  return value === 'xhigh' ? 'Extra high' : inWords(value);
}
const { skills, seeds } = useMatrixResources(props.projectId, () =>
  props.configs.some(
    ({ version }) =>
      version.harnessSettings?.skillVersionIds.length ||
      version.harnessSettings?.seedMemoryVersionId,
  ),
);
const names = computed(
  () =>
    new Map(
      [...(skills.data.value ?? []), ...(seeds.data.value ?? [])].map((v) => [
        v.versionId,
        configVersionName(v),
      ]),
    ),
);
function pin(id: string | undefined | null) {
  return id ? (names.value.get(id) ?? 'Version ' + id.slice(0, 8)) : 'None';
}
const extra = [
  {
    key: 'instructions',
    name: 'Instructions',
    value: (v: ConfigVersionAnswer) => v.harnessSettings?.instructions || 'None',
  },
  {
    key: 'skillVersionIds',
    name: 'Skill versions',
    value: (v: ConfigVersionAnswer) =>
      v.harnessSettings?.skillVersionIds.map(pin).join(', ') || 'None',
  },
  {
    key: 'seedMemoryVersionId',
    name: 'Seed memory',
    value: (v: ConfigVersionAnswer) => pin(v.harnessSettings?.seedMemoryVersionId),
  },
] as const;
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
          {{ shown(field, version.settings) }}
        </td>
      </tr>
      <tr v-for="field in extra" :key="field.key">
        <th scope="row">{{ field.name }}</th>
        <td
          v-for="{ id, version, comparison } in configs"
          :key="id"
          :class="{ changed: differs(comparison, field.key) }"
        >
          {{ field.value(version) }}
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
