<script setup lang="ts">
import type { Matrix, MatrixCell, MatrixDimension } from '@goblet/api/matrix';
import { computed, ref } from 'vue';
import TableDetails from '../ui/TableDetails.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import { counted } from '../ui/words';
import { dimensionNames, useMatrixLabels } from './matrix';

const props = defineProps<{ projectId: string; matrix: Matrix; selectedOnly?: boolean }>();
const labels = useMatrixLabels(props.projectId, () => props.matrix);
const cells = computed(() => props.matrix.cells.filter((c) => !props.selectedOnly || c.selected));
function coordinate(cell: MatrixCell, d: MatrixDimension): string {
  return d === 'modelConfigVersionId' || d === 'harnessConfigVersionId'
    ? cell.selection[d]
    : JSON.stringify(cell.selection.overrides[d]);
}
function group(list: MatrixCell[], dimension: MatrixDimension) {
  return Map.groupBy(list, (cell) => coordinate(cell, dimension));
}
const options = computed(() =>
  props.matrix.dimensions.map((dimension) => ({
    dimension,
    name: dimensionNames[dimension],
    values: Array.from(group(cells.value, dimension), ([id, group]) => ({
      id,
      name: group[0] ? labels.value.value(group[0], dimension) : id,
    })),
  })),
);
const varying = options.value.toSorted(
  (a, b) => Number(b.values.length > 1) - Number(a.values.length > 1),
);
const row = ref<MatrixDimension>(varying[0]?.dimension ?? 'modelConfigVersionId');
const column = ref<MatrixDimension>(varying[1]?.dimension ?? 'harnessConfigVersionId');
const filters = ref<Partial<Record<MatrixDimension, string>>>({});
const others = computed(() =>
  options.value.filter(({ dimension }) => dimension !== row.value && dimension !== column.value),
);
function pivot(axis: 'row' | 'column', event: Event) {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  const next = props.matrix.dimensions.find((d) => d === target.value);
  if (!next) return;
  const [chosen, other] = axis === 'row' ? [row, column] : [column, row];
  if (next === other.value) other.value = chosen.value;
  chosen.value = next;
  filters.value[next] = '';
}
function filter(dimension: MatrixDimension, event: Event) {
  if (event.target instanceof HTMLSelectElement) filters.value[dimension] = event.target.value;
}
const visible = computed(() =>
  cells.value.filter((c) =>
    others.value.every(({ dimension }) => {
      const filter = filters.value[dimension];
      return !filter || coordinate(c, dimension) === filter;
    }),
  ),
);
const activeFilters = computed(() =>
  others.value.flatMap(({ name, dimension, values }) => {
    const selected = values.find((v) => v.id === filters.value[dimension]);
    return selected ? [name + ' = ' + selected.name] : [];
  }),
);
function headers(dimension: MatrixDimension) {
  return Array.from(group(visible.value, dimension), ([id, cells]) => ({
    id,
    cells,
    label: cells[0] ? labels.value.value(cells[0], dimension) : id,
  }));
}
const columns = computed(() => headers(column.value));
// Give each additional combination its own row so all columns align on the same settings.
const rows = computed(() => {
  const detail = others.value.map((o) => o.dimension);
  return headers(row.value).flatMap((r) => {
    // Repeated values (e.g. two identical step budgets) share a run but have separate controls.
    const occurrences = new Map<string, number>();
    const groups = Map.groupBy(r.cells, (cell) => {
      const settings = detail.map((d) => coordinate(cell, d));
      const position = JSON.stringify([coordinate(cell, column.value), ...settings]);
      const index = occurrences.get(position) ?? 0;
      occurrences.set(position, index + 1);
      return JSON.stringify([index, ...settings]);
    });
    return Array.from(groups, ([key, cells]) => ({
      id: JSON.stringify([r.id, key]),
      cells,
      label: r.label,
      detail: cells[0] && detail.length ? labels.value.describe(cells[0], detail) : '',
      byColumn: new Map(cells.map((cell) => [coordinate(cell, column.value), cell])),
    }));
  });
});
</script>
<template>
  <div class="stack pivot">
    <div class="fields screen-only">
      <FormField v-slot="{ field }" label="Rows">
        <select v-bind="field" :value="row" @change="pivot('row', $event)">
          <option v-for="o in options" :key="o.dimension" :value="o.dimension">{{ o.name }}</option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Columns">
        <select v-bind="field" :value="column" @change="pivot('column', $event)">
          <option v-for="o in options" :key="o.dimension" :value="o.dimension">{{ o.name }}</option>
        </select>
      </FormField>
      <FormField
        v-for="o in others"
        :key="o.dimension"
        v-slot="{ field }"
        :label="'Filter ' + o.name.toLowerCase()"
      >
        <select
          v-bind="field"
          :value="filters[o.dimension] ?? ''"
          @change="filter(o.dimension, $event)"
        >
          <option value="">All</option>
          <option v-for="v in o.values" :key="v.id" :value="v.id">{{ v.name }}</option>
        </select>
      </FormField>
    </div>
    <div class="toolbar">
      <slot name="all" :cells="visible" />
      <span class="muted">{{ counted(visible.length, 'combination') }} shown</span>
      <span v-if="activeFilters.length" class="muted"
        >{{ activeFilters.join(' · ') }} ·
        {{ counted(cells.length - visible.length, 'combination') }} omitted</span
      >
      <button
        v-if="visible.length !== cells.length"
        type="button"
        class="link screen-only"
        @click="filters = {}"
      >
        Clear filters
      </button>
    </div>
    <DataTable
      v-if="visible.length"
      :max-rows="7"
      fixed
      :min-width="130 + columns.length * 170"
      style="--lines: 3"
    >
      <thead>
        <tr>
          <th scope="col">{{ dimensionNames[row] }} / {{ dimensionNames[column] }}</th>
          <th v-for="c in columns" :key="c.id" scope="col">
            <slot name="column" :cells="c.cells" :label="c.label">{{ c.label }}</slot>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id">
          <th scope="row">
            <slot name="row" :cells="r.cells" :label="r.label" :detail="r.detail">{{
              r.label
            }}</slot>
            <TableDetails
              v-if="r.detail"
              :fold="r.detail.length > 100"
              :summary="r.detail.slice(0, 45) + '…'"
            >
              <p class="muted">{{ r.detail }}</p>
            </TableDetails>
          </th>
          <td v-for="c in columns" :key="c.id">
            <slot
              v-if="r.byColumn.has(c.id)"
              name="cell"
              :cell="r.byColumn.get(c.id)!"
              :label="labels.describe(r.byColumn.get(c.id)!)"
            />
            <span v-else class="muted">No combination</span>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </div>
</template>
<style scoped>
.pivot {
  min-width: 0;
}
.fields {
  --field-width: 155px;
}
td,
th {
  vertical-align: top;
  overflow-wrap: anywhere;
  max-width: 24rem;
  white-space: normal;
}
thead th:first-child {
  width: 190px;
}
@media (max-width: 860px) {
  thead th:first-child {
    width: 130px;
  }
}
</style>
