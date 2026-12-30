<script setup lang="ts">
import { computed } from 'vue';
import { showPercent, showPoints } from '../experiments/verdict-words';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import { configColour } from '../ui/config-colour';

/** The pass rate of each config, and its change from the baseline. The slot links a rate. */
const props = defineProps<{
  rows: {
    id: string;
    name: string;
    madeOf: string;
    place: number;
    rate: number | undefined;
  }[];
}>();
const baseline = computed(() => props.rows.find(({ place }) => place === 0)?.rate);
const cells = computed(() =>
  props.rows.map((row) => ({
    ...row,
    change:
      row.place === 0 || baseline.value === undefined || row.rate === undefined
        ? undefined
        : showPoints(100 * (row.rate - baseline.value)),
  })),
);
</script>

<template>
  <DataTable :min-width="252">
    <thead>
      <tr>
        <th scope="col">Config</th>
        <th scope="col" class="cell">All tasks</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in cells" :key="row.id">
        <th scope="row">
          <ConfigName :name="row.name" :place="row.place" />
          <p class="muted">{{ row.madeOf }}</p>
        </th>
        <td>
          <ShadeCell :share="row.rate" :colour="configColour(row.place)">
            <b v-if="row.rate !== undefined"
              ><slot :row="row.id" :text="showPercent(row.rate)">{{
                showPercent(row.rate)
              }}</slot></b
            >
            <span v-else class="muted">No pass rate</span>
            <p v-if="row.change">{{ row.change }}</p>
          </ShadeCell>
        </td>
      </tr>
    </tbody>
  </DataTable>
</template>

<style scoped>
/* In line with the name, past its colour. */
th p {
  margin-left: 17px;
}

.cell {
  padding-left: 12px;
}

tbody tr {
  border: 0;
}

td {
  padding: 2px;
}
</style>
