<script setup lang="ts">
import type { MatrixAnswer, MatrixRequest, MatrixDimension, MatrixCell } from '@goblet/api/matrix';
import { computed, ref } from 'vue';
import { counted } from '../ui/words';
import TableDetails from '../ui/TableDetails.vue';
import FormField from '../ui/FormField.vue';
import StateLine from '../ui/StateLine.vue';
import CheckOption from '../ui/CheckOption.vue';
import { showCost } from '../trials/trace-figures';
import { matrixRequest, dimensionNames, useMatrixLabels } from './matrix';
import MatrixPivot from './MatrixPivot.vue';

const props = defineProps<{ projectId: string; preview: MatrixAnswer }>();
const emit = defineEmits<{ change: [request: MatrixRequest] }>();
const matrix = computed(() => props.preview.matrix);
const labels = useMatrixLabels(props.projectId, () => matrix.value);
const selected = computed(() => matrix.value.cells.filter((c) => c.selected));
const byKey = computed(
  () => new Map(matrix.value.cells.map((c, i) => [c.key, { cell: c, number: i + 1 }])),
);
const estimates = computed(
  () => new Map(props.preview.estimate.configs.map((c) => [c.configVersionId, c.costUsd])),
);
function cost(id: string) {
  const value = estimates.value.get(id);
  return value == null ? 'Cost unknown' : showCost(value);
}
function name(key: string) {
  const entry = byKey.value.get(key);
  return entry
    ? '#' + String(entry.number) + ' ' + labels.value.describe(entry.cell)
    : 'Unavailable';
}
function state(cells: MatrixCell[]) {
  const available = cells.filter((c) => !c.reason);
  const included = available.filter((c) => c.selected).length;
  return {
    disabled: !available.length,
    checked: !!included && included === available.length,
    indeterminate: !!included && included < available.length,
  };
}
function select(cells: MatrixCell[]) {
  const next = new Set(selected.value.map((c) => c.key));
  const clear = state(cells).checked;
  for (const cell of cells) {
    if (clear) next.delete(cell.key);
    else if (!cell.reason) next.add(cell.key);
  }
  const request = matrixRequest(matrix.value);
  request.selected = Array.from(next);
  if (request.baseline && !next.has(request.baseline)) delete request.baseline;
  if (request.pairs)
    request.pairs = request.pairs.filter((p) => next.has(p.reference) && next.has(p.compared));
  emit('change', request);
}
function baseline(event: Event) {
  if (event.target instanceof HTMLSelectElement)
    emit('change', { ...matrixRequest(matrix.value), baseline: event.target.value });
}
function compare(d: MatrixDimension) {
  const request = matrixRequest(matrix.value);
  const by = new Set(request.compareBy);
  if (by.has(d)) by.delete(d);
  else by.add(d);
  emit('change', { ...request, compareBy: Array.from(by) });
}
const reference = ref('');
const compared = ref('');
const pairs = computed(() => matrix.value.request.pairs ?? []);
const selectable = computed(() =>
  selected.value.filter((c) => !c.equivalentTo && c.key !== matrix.value.baseline),
);
const validPair = computed(
  () =>
    reference.value !== compared.value &&
    [reference.value, compared.value].every((k) => selectable.value.some((c) => c.key === k)) &&
    !pairs.value.some((p) =>
      [p.reference, p.compared].every((k) => k === reference.value || k === compared.value),
    ),
);
function addPair() {
  const pair = { reference: reference.value, compared: compared.value };
  emit('change', { ...matrixRequest(matrix.value), pairs: [...pairs.value, pair] });
  compared.value = '';
}
</script>
<template>
  <div class="stack">
    <p aria-live="polite">
      {{ selected.length }} selected ·
      {{ selected.filter((c) => c.equivalentTo).length }} equivalent ·
      {{ matrix.cells.filter((c) => c.reason).length }} incompatible. Identical effective settings
      share one run.
    </p>
    <MatrixPivot :project-id :matrix>
      <template #all="{ cells }">
        <label
          ><input type="checkbox" v-bind="state(cells)" @change="select(cells)" /> Select all
          shown</label
        >
      </template>
      <template #row="{ cells, label, detail }">
        <label
          ><input
            type="checkbox"
            v-bind="state(cells)"
            :aria-label="['Select row ' + label, detail].filter(Boolean).join(' · ')"
            @change="select(cells)"
          />
          {{ label }}</label
        >
      </template>
      <template #column="{ cells, label }">
        <label
          ><input
            type="checkbox"
            v-bind="state(cells)"
            :aria-label="'Select column ' + label"
            @change="select(cells)"
          />
          {{ label }}</label
        >
      </template>
      <template #cell="{ cell, label }">
        <StateLine v-if="cell.reason" tone="bad" state="Incompatible">{{ cell.reason }}</StateLine>
        <template v-else>
          <label
            ><input
              type="checkbox"
              :checked="cell.selected"
              :aria-label="'Select cell ' + label"
              @change="select([cell])"
            />
            #{{ byKey.get(cell.key)?.number }} ·
            {{
              cell.key === matrix.baseline ? 'Baseline' : cell.selected ? 'Selected' : 'Left out'
            }}</label
          >
          <p v-if="cell.equivalentTo" class="muted">
            Same run as #{{ byKey.get(cell.equivalentTo)?.number }}
          </p>
          <p v-else-if="cell.configVersionId" class="muted">{{ cost(cell.configVersionId) }}</p>
          <TableDetails
            v-if="cell.resolved?.warnings.length"
            :fold="cell.resolved.warnings.length > 1"
            :summary="counted(cell.resolved.warnings.length, 'warning')"
          >
            <StateLine v-for="warning in cell.resolved.warnings" :key="warning" tone="warn">{{
              warning
            }}</StateLine>
          </TableDetails>
        </template>
      </template>
    </MatrixPivot>
    <template v-if="selected.length">
      <FormField
        v-slot="{ field }"
        label="Baseline"
        hint="Every other distinct run is compared with this one."
      >
        <select v-bind="field" :value="matrix.baseline" @change="baseline">
          <option v-for="c in selected" :key="c.key" :value="c.key">{{ name(c.key) }}</option>
        </select>
      </FormField>
      <h3>Additional planned comparisons</h3>
      <p class="muted">
        Compare every pair along a dimension while holding all other choices fixed. Repeated pairs
        count once and add no trials.
      </p>
      <div class="toolbar">
        <CheckOption
          v-for="d in matrix.dimensions"
          :key="d"
          :name="dimensionNames[d]"
          :aria-label="'Compare by ' + dimensionNames[d].toLowerCase()"
          :checked="matrix.request.compareBy?.includes(d) ?? false"
          @change="compare(d)"
        />
      </div>
      <details v-if="selectable.length > 1 || pairs.length" :open="!!pairs.length">
        <summary>Individual pairs</summary>
        <div class="fields">
          <FormField v-slot="{ field }" label="Reference">
            <select v-bind="field" v-model="reference">
              <option value="">Choose a run</option>
              <option v-for="c in selectable" :key="c.key" :value="c.key">{{ name(c.key) }}</option>
            </select>
          </FormField>
          <FormField v-slot="{ field }" label="Compared run">
            <select v-bind="field" v-model="compared">
              <option value="">Choose a run</option>
              <option v-for="c in selectable" :key="c.key" :value="c.key">{{ name(c.key) }}</option>
            </select>
          </FormField>
        </div>
        <button type="button" class="button" :disabled="!validPair" @click="addPair">
          Add pair
        </button>
        <p v-for="(p, i) in pairs" :key="p.reference + p.compared">
          {{ name(p.compared) }} against {{ name(p.reference) }}
          <button
            type="button"
            class="link"
            @click="
              emit('change', {
                ...matrixRequest(matrix),
                pairs: pairs.filter((_, index) => index !== i),
              })
            "
          >
            Remove pair
          </button>
        </p>
      </details>
    </template>
    <StateLine v-if="preview.trials > 20000" tone="warn"
      >Reduce {{ counted(preview.trials, 'trial') }} to at most 20,000 before locking.</StateLine
    >
    <p class="muted">
      Sample size, follow-up and statistical calibration support up to 100 comparisons.
    </p>
  </div>
</template>
<style scoped>
label,
summary {
  cursor: pointer;
}
.toolbar {
  gap: 6px;
}
details .fields {
  margin-block: 8px;
}
</style>
