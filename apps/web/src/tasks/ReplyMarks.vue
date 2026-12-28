<script setup lang="ts">
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';

/** A person's mark and note for each criterion of a reply. Those of a labelled reply are final. */
defineProps<{
  criteria: { id: string; text: string; required: boolean }[];
  labelled: boolean;
  busy: boolean;
}>();
const marks = defineModel<{ id: string; met: boolean | null; note: string }[]>({ required: true });
</script>

<template>
  <AppNote v-if="labelled" locked
    >This reply is labelled. Its marks are final, because calibrations are measured against
    them.</AppNote
  >
  <DataTable fixed :min-width="labelled ? undefined : 460">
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
        <template v-if="labelled">
          <td>
            <StateBadge :tone="m.met ? 'good' : 'bad'">{{ m.met ? 'Met' : 'Not met' }}</StateBadge>
          </td>
          <td class="note">{{ m.note }}</td>
        </template>
        <template v-else>
          <td>
            <select v-model="m.met" :disabled="busy" :aria-label="'Mark ' + m.id">
              <option :value="null" disabled>Choose</option>
              <option :value="true">Met</option>
              <option :value="false">Not met</option>
            </select>
          </td>
          <td><input v-model="m.note" :disabled="busy" :aria-label="'Human note ' + m.id" /></td>
        </template>
      </tr>
    </tbody>
  </DataTable>
</template>

<style scoped>
.mark {
  width: 104px;
}

.note {
  overflow-wrap: anywhere;
}

td > :is(select, input) {
  width: 100%;
}
</style>
