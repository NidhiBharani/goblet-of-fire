<script setup lang="ts">
import { compareConfigs } from '@goblet/api/config-difference';
import { refusals, type Options } from '@goblet/api/allowed-options';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';
import { shown, type ProfileName } from './coverage';
import { optionPath, optionsSchema, type Pair } from './options';
type Version = Parameters<typeof compareConfigs>[0] & Pair;
const props = defineProps<{
  from: Version;
  to: Version;
  profiles: ProfileName[];
  left: string;
  right: string;
  options: Options;
}>();
const { data: base } = useAnswer(() => optionPath(props.from), optionsSchema);
const diff = computed(() =>
  compareConfigs(props.from, props.to, [
    ...refusals(props.options, props.from.settings),
    ...refusals(base.value ?? {}, props.to.settings),
  ]),
);
</script>
<template>
  <DataTable v-if="diff.differences.length">
    <thead>
      <tr>
        <th>Setting</th>
        <th>{{ left }}</th>
        <th>{{ right }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="d in diff.differences" :key="d.part">
        <th scope="row">{{ d.name }}</th>
        <td>{{ shown(d.part, d.from, profiles) }}</td>
        <td>
          {{ shown(d.part, d.to, profiles) }}
          <StateBadge v-if="d.forced" tone="warn"
            >Forced · {{ d.forced }} The cause cannot be isolated.</StateBadge
          >
        </td>
      </tr>
    </tbody></DataTable
  >
  <StateBadge v-if="diff.warning" tone="warn">{{ diff.warning }}</StateBadge>
  <span v-else>{{ diff.differences.length ? 'One difference' : 'No changes' }}</span>
</template>
