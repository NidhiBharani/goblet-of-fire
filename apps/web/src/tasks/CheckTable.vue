<script setup lang="ts">
import type { TaskVersionAnswer } from '@goblet/api/task';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import { checkTypeNames } from './check-types';
import CheckTarget from './CheckTarget.vue';

/** The graders of a task version, what each looks for and when the task passes. */
defineProps<{
  task: Pick<TaskVersionAnswer, 'checks' | 'scoring' | 'criteria' | 'passMark'>;
  title?: string;
}>();
</script>

<template>
  <AppCard :title="title ?? 'Graders'">
    <DataTable v-if="task.checks.length || task.criteria.length" fixed>
      <thead>
        <tr>
          <th scope="col">Grader</th>
          <th scope="col">Target</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="check in task.checks" :key="check.name">
          <th scope="row">
            {{ check.name }}
            <div class="muted">{{ checkTypeNames[check.type] }}</div>
            <div v-if="check.weight !== 1 || check.required" class="muted">
              Weight {{ check.weight }}{{ check.required ? ', required' : '' }}
            </div>
          </th>
          <td>
            <CheckTarget :check />
          </td>
        </tr>
        <tr v-if="task.criteria.length">
          <th scope="row">
            Rubric
            <div v-if="task.scoring.rule === 'weighted'" class="muted">
              Weight {{ task.scoring.rubricWeight }}
            </div>
          </th>
          <td>Marked by the judge, pass mark {{ task.passMark }}%</td>
        </tr>
      </tbody>
    </DataTable>
    <p v-else class="muted">No graders yet.</p>
    <p v-if="task.scoring.rule === 'weighted'" class="muted">
      Weighted score, pass mark {{ task.scoring.passMark }}%. Every required check and criterion
      must pass.
    </p>
    <p v-else class="muted">All graders must pass.</p>
  </AppCard>
</template>

<style scoped>
th,
td {
  vertical-align: top;
  overflow-wrap: anywhere;
}
</style>
