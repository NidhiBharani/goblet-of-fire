<script setup lang="ts">
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import TableDetails from '../ui/TableDetails.vue';
import ConfigName from '../ui/ConfigName.vue';
import { counted, harnessBuild, madeOfVersion } from '../ui/words';
import BaselineDifference from './BaselineDifference.vue';
import { useMayReset } from './may-reset';
import { configsOf } from './plan-labels';
import PlannedConfigs from './PlannedConfigs.vue';
import { useMatrixLabels } from './matrix';

const props = defineProps<{
  projectId: string;
  versions: ConfigVersionAnswer[];
  comparisons: PlannedComparison[];
}>();
const plan = defineModel<Plan>('plan', { required: true });
const mayChange = useMayReset();
const labels = useMatrixLabels(props.projectId, () => plan.value.matrix);
const rows = computed(() => {
  const { compared, matrix } = plan.value;
  const variations = matrix?.dimensions.filter(
    (d) => d !== 'modelConfigVersionId' && d !== 'harnessConfigVersionId',
  );
  const cells = new Map(
    matrix?.cells.filter((c) => c.selected && !c.equivalentTo).map((c) => [c.configVersionId, c]),
  );
  return configsOf(plan.value, props.versions, props.comparisons).map((config) => {
    const cell = cells.get(config.id);
    return {
      ...config,
      /** What of the plan holds its label. The baseline has a fixed one. */
      planned: compared.find((c) => c.configVersionId === config.id),
      settings: cell ? labels.value.describe(cell, variations) : '',
    };
  });
});
</script>
<template>
  <AppCard title="Configs">
    <template v-if="mayChange" #aside><slot /></template>
    <p v-if="!rows.length" class="muted">
      Choose model and harness config versions. Any settings varied here stay in this experiment.
    </p>
    <template v-else>
      <p class="muted">
        {{ counted(rows.length, 'distinct run') }} ·
        {{ counted(plannedComparisons(plan), 'planned comparison')
        }}<template v-if="plan.matrix">
          ·
          {{
            counted(plan.matrix.cells.filter((c) => c.selected).length, 'selected cell')
          }}</template
        >
      </p>
      <PlannedConfigs>
        <tr v-for="({ id, label, planned, version, settings, comparison }, i) in rows" :key="id">
          <th scope="row">
            <ConfigName v-if="planned && mayChange" name="" :place="i"
              ><input
                v-model="planned.label"
                aria-label="Label"
                required
                maxlength="80"
                autocomplete="off"
            /></ConfigName>
            <ConfigName v-else :name="label" :place="i" />
            <p v-if="version" class="muted table-preview" :title="version.name">
              {{ version.name }}
            </p>
          </th>
          <td>
            <TableDetails
              v-if="version"
              :fold="!!settings && madeOfVersion(version).length > 45"
              :summary="harnessBuild(version.harness)"
            >
              {{ madeOfVersion(version) }}
            </TableDetails>
            <span v-else>Unavailable</span>
            <TableDetails v-if="settings" :fold="settings.length > 100" summary="Varied settings">
              <p>{{ settings }}</p>
            </TableDetails>
          </td>
          <td :class="{ difference: comparison }">
            <BaselineDifference v-if="comparison" :comparison />
          </td>
        </tr>
      </PlannedConfigs>
    </template>
  </AppCard>
</template>
<style scoped>
input {
  width: 100%;
  min-width: 0;
}
th,
td {
  overflow-wrap: anywhere;
}
</style>
