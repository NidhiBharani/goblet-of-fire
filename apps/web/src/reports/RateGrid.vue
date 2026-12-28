<script setup lang="ts">
import { computed } from 'vue';
import { showPercent, showPoints } from '../experiments/verdict-words';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import { configColour } from '../ui/config-colour';

/** The pass rate of each config with each agent, and its change from the baseline. The slot links a rate. */
const props = defineProps<{
  /** The first of `rates` is for all agents, the rest are in the order of `columns`. */
  rows: {
    id: string;
    name: string;
    madeOf: string;
    place: number;
    rates: (number | undefined)[];
  }[];
  columns: { id: string; name: string }[];
}>();
const baseline = computed(() => props.rows.find(({ place }) => place === 0));
const cells = computed(() =>
  props.rows.map((row) => ({
    ...row,
    cells: row.rates.map((rate, i) => {
      const from = baseline.value?.rates[i];
      return {
        rate,
        column: props.columns[i - 1]?.id,
        change:
          row.place === 0 || from === undefined || rate === undefined
            ? undefined
            : showPoints(100 * (rate - from)),
      };
    }),
  })),
);
</script>

<template>
  <DataTable :min-width="170 + 82 * (columns.length + 1)">
    <thead>
      <tr>
        <th scope="col">Config</th>
        <th scope="col" class="cell">{{ columns.length ? 'All agents' : 'All tasks' }}</th>
        <th v-for="{ id, name } in columns" :key="id" scope="col" class="cell">{{ name }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in cells" :key="row.id">
        <th scope="row">
          <ConfigName :name="row.name" :place="row.place" />
          <p class="muted">{{ row.madeOf }}</p>
        </th>
        <td v-for="{ rate, column, change } in row.cells" :key="column ?? ''">
          <ShadeCell :share="rate" :colour="configColour(row.place)">
            <b v-if="rate !== undefined"
              ><slot :row="row.id" :column :text="showPercent(rate)">{{
                showPercent(rate)
              }}</slot></b
            >
            <span v-else class="muted">No pass rate</span>
            <p v-if="change">{{ change }}</p>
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
