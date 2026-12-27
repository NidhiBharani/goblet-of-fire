<script setup lang="ts">
import CodeBlock from '../ui/CodeBlock.vue';
import AppCard from '../ui/AppCard.vue';
import { validationSchema, type TaskVersionAnswer } from '@goblet/api/task';
import { z } from 'zod';
import { computed } from 'vue';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { useSession, holds } from '../access/session';
import ErrorNote from '../ui/ErrorNote.vue';
import DataTable from '../ui/DataTable.vue';
import RubricMarks from './RubricMarks.vue';
const props = defineProps<{ projectId: string; task: TaskVersionAnswer }>();
const emit = defineEmits<{ ready: [] }>();
const session = useSession();
const edit = computed(() => holds(session.value, 'task.edit', props.projectId));
const path = () => '/projects/' + props.projectId + '/task-versions/' + props.task.versionId;
const pending = (state?: string) => state === 'waiting' || state === 'running';
const {
  data: validation,
  readAgain,
  failure: readFailure,
} = useAnswer(
  () => path() + '/validation',
  validationSchema.nullable(),
  (v) => (pending(v?.state) ? 1000 : false),
);
const { run, busy, failure } = useAction();
function act(action: 'ready' | 'validation') {
  return run(async () => {
    await callApi('POST', path() + '/' + action, { answer: z.object({ state: z.string() }) });
    if (action === 'ready') emit('ready');
    else await readAgain();
  });
}
</script>
<template>
  <AppCard :title="'Validation · ' + (validation?.state ?? 'Not run')"
    ><template #aside>
      <button
        v-if="edit"
        class="button"
        :disabled="busy || pending(validation?.state)"
        @click="act('validation')"
      >
        {{ validation ? 'Run again' : 'Run validation' }}
      </button>
    </template>
    <ErrorNote v-if="failure || readFailure">{{ failure || readFailure }}</ErrorNote>
    <DataTable v-if="validation?.checks.length">
      <thead>
        <tr>
          <th>Check</th>
          <th>Result</th>
          <th>Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="c in validation.checks" :key="c.name">
          <th>{{ c.name.replaceAll('_', ' ') }}</th>
          <td>{{ c.outcome.replaceAll('_', ' ') }}</td>
          <td>
            {{ c.detail }}
            <p v-if="c.judgeCalibrated === false">Judge not calibrated</p>
            <details v-if="c.grade">
              <summary>Grader output · {{ c.grade.score }} of 100</summary>
              <p v-for="check in c.grade.checks" :key="check.name">
                {{ check.name }} · {{ check.outcome }} · {{ check.message }} · Expected
                {{ check.expected }} · Found {{ check.found ?? 'nothing' }}
              </p>
              <div v-for="test in c.grade.test_runs" :key="test.name">
                {{ test.name }} · {{ test.passed }} passed · {{ test.failed }} failed<CodeBlock
                  :text="test.output"
                  :label="test.name"
                  wrap
                />
              </div>
              <RubricMarks
                v-if="c.grade.rubric_result"
                :result="c.grade.rubric_result"
                :criteria="task.criteria"
              />
            </details>
          </td>
        </tr></tbody
    ></DataTable>
    <button
      v-if="edit && task.reviewMode === 'none' && task.state === 'draft'"
      class="button primary"
      :disabled="busy || validation?.state !== 'passed'"
      @click="act('ready')"
    >
      Mark as ready
    </button>
  </AppCard>
</template>
