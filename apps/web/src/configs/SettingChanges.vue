<script setup lang="ts">
import type { HarnessSettings, ModelSettings } from '@goblet/api/config';
import { computed } from 'vue';
import DataTable from '../ui/DataTable.vue';
import { counted } from '../ui/words';
import { harnessValues, modelValues, pin, type Version } from './library';
import { useResources } from './resources';

const props = defineProps<{
  projectId?: string | undefined;
  from: Version;
  to: { settings: HarnessSettings | ModelSettings; pin: string; number?: number };
}>();
const { resourceName } = useResources(props.projectId ?? '', 'harness' in props.from, true);
function rows(label: string, settings: ModelSettings | HarnessSettings): Record<string, string> {
  return 'stepBudget' in settings
    ? { 'Harness build': label, ...harnessValues(settings, resourceName) }
    : { 'Model entry': label, ...modelValues(settings) };
}
const changes = computed(() => {
  const before = rows(pin(props.from), props.from.settings);
  const after = rows(props.to.pin, props.to.settings);
  return Object.entries(before)
    .filter(([name, value]) => after[name] !== value)
    .map(([name, value]) => ({ name, value, next: after[name] }));
});
</script>
<template>
  <p v-if="!changes.length" class="muted">No changes</p>
  <template v-else>
    <p class="muted">
      {{ counted(changes.length, 'change')
      }}{{
        changes.length === 1
          ? ' isolates one setting.'
          : '. The effect of one setting cannot be isolated.'
      }}
    </p>
    <DataTable fixed>
      <thead>
        <tr>
          <th scope="col">Setting</th>
          <th scope="col">Version {{ from.number }}</th>
          <th scope="col">{{ to.number ? 'Version ' + to.number : 'This edit' }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="change in changes" :key="change.name">
          <th scope="row">{{ change.name }}</th>
          <td>{{ change.value }}</td>
          <td>{{ change.next }}</td>
        </tr>
      </tbody>
    </DataTable>
  </template>
</template>
<style scoped>
td,
th {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
