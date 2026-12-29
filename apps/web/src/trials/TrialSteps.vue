<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import type { TraceEvent } from '@goblet/contracts';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import StateBadge from '../ui/StateBadge.vue';
import AssessmentDetails from './AssessmentDetails.vue';
import FileChanges from './FileChanges.vue';
import LongText from './LongText.vue';

const props = defineProps<{
  trial: TrialAnswer;
  attempt: TrialAnswer['attempts'][number] | undefined;
  trace: TraceEvent[];
}>();

/** Execution belongs to the selected attempt. Only the final attempt has the trial's marks. */
const rows = computed(() => {
  const { trial, attempt, trace } = props;
  const last = attempt?.number === trial.attempts.at(-1)?.number;
  return (trial.grading.assessments ?? []).flatMap((assessment) => {
    const { step } = assessment;
    if (!last && step === null) return [];
    const instruction = step === null ? undefined : trial.task.steps?.[step - 1];
    const output = attempt?.output?.steps?.find((item) => item.position === step);
    const skipped = trace.find(
      (event) => event.type === 'task_step_skipped' && event.position === step,
    );
    const result = last ? trial.grade?.assessments?.find((item) => item.step === step) : undefined;
    return [
      {
        step,
        instruction,
        output,
        result,
        grading: last ? assessment : undefined,
        skipReason: skipped?.type === 'task_step_skipped' ? skipped.reason : undefined,
      },
    ];
  });
});
</script>

<template>
  <AppCard
    v-for="{ step, instruction, output, result, grading, skipReason } in rows"
    :key="step ?? 'task'"
    :title="step === null ? 'Task assessment' : 'Task step ' + String(step)"
  >
    <template #aside>
      <span v-if="instruction"
        >Session {{ instruction.session
        }}{{ instruction.resetWorkspace ? ' · Workspace reset' : '' }}</span
      >
      <StateBadge v-if="skipReason || result?.status === 'skipped'" tone="neutral">
        {{ output ? 'Skipped in this scoring' : 'Skipped' }}
      </StateBadge>
      <StateBadge v-else-if="output?.status === 'budget_reached'" tone="bad"
        >Budget reached</StateBadge
      >
      <StateBadge v-else-if="output?.status === 'interrupted'" tone="warn">Interrupted</StateBadge>
      <StateBadge v-else-if="result?.grade" :tone="result.grade.passed ? 'good' : 'bad'">{{
        result.grade.passed ? 'Passed' : 'Failed'
      }}</StateBadge>
      <StateBadge v-else-if="output" tone="neutral">Completed</StateBadge>
    </template>
    <LongText v-if="instruction" class="quoted" :text="output?.prompt ?? instruction.prompt" />
    <p v-if="skipReason" class="muted">{{ skipReason }}</p>
    <template v-if="output">
      <h3>Reply</h3>
      <LongText v-if="output.finalAnswer" :text="output.finalAnswer" />
      <p v-else class="muted">No reply</p>
      <template v-if="output.changes">
        <h3>File changes</h3>
        <FileChanges :changes="output.changes" />
      </template>
    </template>
    <p v-if="result" class="muted">
      Weight {{ result.weight ?? 1 }}{{ result.required ? ' · Required' : ''
      }}{{ result.stop_on_failure ? ' · Stop on failure' : '' }}
    </p>
    <AssessmentDetails v-if="grading" :grading :grade="result?.grade" :model="trial.realModel" />
  </AppCard>
</template>
