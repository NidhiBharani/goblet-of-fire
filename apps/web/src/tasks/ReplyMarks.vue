<script setup lang="ts">
import DataTable from '../ui/DataTable.vue';

/** A person's mark and note for each criterion of a reply. Final marks are read, not changed. */
defineProps<{
  criteria: { id: string; text: string; required: boolean }[];
  locked: boolean;
}>();
const marks = defineModel<{ id: string; met: boolean | null; note: string }[]>({ required: true });
</script>

<template>
  <DataTable fixed :min-width="460">
    <thead>
      <tr>
        <th scope="col">Criterion</th>
        <th scope="col" class="mark">Mark</th>
        <th scope="col">Human note</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(m, i) in marks" :key="m.id">
        <th scope="row">
          {{ criteria[i]?.text }}
          <div v-if="criteria[i]?.required" class="muted">Required</div>
        </th>
        <td>
          <select v-model="m.met" :disabled="locked" :aria-label="'Mark ' + m.id">
            <option :value="null" disabled>Choose</option>
            <option :value="true">Met</option>
            <option :value="false">Not met</option>
          </select>
        </td>
        <td><input v-model="m.note" :disabled="locked" :aria-label="'Human note ' + m.id" /></td>
      </tr>
    </tbody>
  </DataTable>
</template>

<style scoped>
.mark {
  width: 120px;
}

td > :is(select, input) {
  width: 100%;
}
</style>
