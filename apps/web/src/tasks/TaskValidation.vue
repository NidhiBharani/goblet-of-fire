<script setup lang="ts">
import {
  validationSchema,
  type TaskValidationAnswer,
  type TaskVersionAnswer,
} from '@goblet/api/task';
import { computed } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateLine from '../ui/StateLine.vue';
import MemoryCheck from './MemoryCheck.vue';
import RubricMarks from './RubricMarks.vue';
import { workState } from './states';
import StateTag from './StateTag.vue';
import { validationName, validationResult } from './validation';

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
  retry,
} = useAnswer(
  () => path() + '/validation',
  // The API answers nothing at all while a version was never validated.
  validationSchema.nullish().transform((v) => v ?? null),
  (v) => (pending(v?.state) || v?.checks.some((c) => c.unfinishedTrials) ? 1000 : false),
);
const { run, busy, failure } = useAction();
function act(action: 'ready' | 'validation') {
  return run(async () => {
    await callApi('POST', path() + '/' + action, { answer: z.object({ state: z.string() }) });
    if (action === 'ready') emit('ready');
    else await readAgain();
  });
}
type Line = NonNullable<TaskValidationAnswer['checks'][number]['grade']>['checks'][number];
const toneOf = ({ outcome }: Line) =>
  outcome === 'passed' ? 'good' : outcome === 'failed' ? 'bad' : 'warn';
</script>
<template>
  <AppCard title="Validation"
    ><template #title>Validation <StateTag :state="workState(validation?.state)" /></template>
    <template v-if="edit" #aside>
      <button
        class="button"
        :disabled="busy || pending(validation?.state)"
        @click="act('validation')"
      >
        {{ validation ? 'Run again' : 'Run validation' }}
      </button>
    </template>
    <ErrorNote v-if="failure || readFailure" :retry>{{ failure || readFailure }}</ErrorNote>
    <p v-if="validation === null" class="muted">
      Checks that the reference solution passes and an untouched workspace fails.
    </p>
    <p v-if="validation?.checks.some((c) => c.judgeCalibrated === false)" class="muted">
      The judge is not calibrated.
    </p>
    <DataTable v-if="validation?.checks.length">
      <thead>
        <tr>
          <th scope="col">Check</th>
          <th scope="col">Result</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="c in validation.checks" :key="String(c.step) + c.name">
          <th scope="row">
            <span class="muted">{{ c.step ? `Step ${c.step}` : 'Task' }}</span><br />{{
              validationName(c.name)
            }}
          </th>
          <td><StateTag :state="validationResult(c)" /></td>
          <td>
            <p v-if="c.outcome !== 'passed' || !c.grade">{{ c.detail }}</p>
            <details v-if="c.grade">
              <summary>Score {{ c.grade.score }} of 100</summary>
              <div class="stack grade">
                <StateLine v-for="check in c.grade.checks" :key="check.name" :tone="toneOf(check)"
                  ><b>{{ check.name }}</b
                  >. {{ check.message }}
                  <span class="muted"
                    >Expected {{ check.expected }}. Found {{ check.found ?? 'nothing' }}.</span
                  ></StateLine
                >
                <div v-for="test in c.grade.test_runs" :key="test.name">
                  <p>{{ test.name }}, {{ test.passed }} passed, {{ test.failed }} failed</p>
                  <CodeBlock :text="test.output" :label="test.name" wrap />
                </div>
                <RubricMarks
                  v-if="c.grade.rubric_result"
                  :result="c.grade.rubric_result"
                  :criteria="c.step ? (task.steps[c.step - 1]?.criteria ?? []) : task.criteria"
                />
              </div>
            </details>
          </td>
        </tr></tbody
    ></DataTable>
    <MemoryCheck
      v-if="edit && validation && !pending(validation.state) && task.sessionCount > 1"
      :path="path()"
      :base="'/projects/' + projectId"
      :running="validation.checks.some((c) => c.unfinishedTrials)"
      @started="readAgain"
    />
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

<style scoped>
th,
td {
  vertical-align: top;
}

.grade {
  margin-top: 8px;
  overflow-wrap: anywhere;
}
</style>
