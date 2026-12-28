<script setup lang="ts">
import type { TaskVersionAnswer } from '@goblet/api/task';
import DataTable from '../ui/DataTable.vue';

/** The criteria of a rubric as the judge marks them. The examples are left out for whom they are hidden. */
defineProps<{ criteria: TaskVersionAnswer['criteria']; examples: boolean }>();
</script>

<template>
  <DataTable :min-width="examples ? 560 : undefined">
    <thead>
      <tr>
        <th scope="col">Criterion</th>
        <th scope="col" class="number">Weight</th>
        <template v-if="examples">
          <th scope="col">Pass example</th>
          <th scope="col">Fail example</th>
        </template>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(c, i) in criteria" :key="c.id">
        <th scope="row">
          {{ i + 1 }}. {{ c.text }}
          <div v-if="c.required" class="muted">Required</div>
        </th>
        <td class="number">{{ c.weight }}</td>
        <template v-if="examples">
          <td>{{ c.passExample || 'None' }}</td>
          <td>{{ c.failExample || 'None' }}</td>
        </template>
      </tr>
    </tbody>
  </DataTable>
</template>
