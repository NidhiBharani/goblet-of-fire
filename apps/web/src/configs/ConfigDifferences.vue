<script setup lang="ts">
import { compareConfigs } from '@goblet/api/config-difference';
import { refusals, type Options } from '@goblet/api/allowed-options';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import StateLine from '../ui/StateLine.vue';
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
const diff = computed(() => {
  // A value that its own side cannot use either is a mistake at its field, not a forced setting.
  const wrong = new Set(refusals(props.options, props.to.settings).map(({ setting }) => setting));
  return compareConfigs(props.from, props.to, [
    ...refusals(props.options, props.from.settings),
    ...refusals(base.value ?? {}, props.to.settings).filter(({ setting }) => !wrong.has(setting)),
  ]);
});
</script>
<template>
  <DataTable v-if="diff.differences.length" fixed>
    <thead>
      <tr>
        <th scope="col" class="setting">Setting</th>
        <th scope="col">{{ left }}</th>
        <th scope="col">{{ right }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="d in diff.differences" :key="d.part">
        <th scope="row">{{ d.name }}</th>
        <td>{{ shown(d.part, d.from, profiles) }}</td>
        <td>
          {{ shown(d.part, d.to, profiles) }}
        </td>
      </tr>
    </tbody></DataTable
  >
  <template v-for="d in diff.differences" :key="d.part">
    <StateLine v-if="d.forced" tone="warn" state="Forced">{{ d.name }}: {{ d.forced }}</StateLine>
  </template>
  <AppNote v-if="!diff.differences.length">No changes</AppNote>
  <AppNote v-else-if="diff.warning" tone="warn"
    >{{ diff.differences.length }} changes: the cause cannot be isolated</AppNote
  >
  <AppNote v-else tone="good">1 change: the cause is isolated</AppNote>
</template>
<style scoped>
.setting {
  width: 30%;
}

td,
th {
  overflow-wrap: anywhere;
}
</style>
