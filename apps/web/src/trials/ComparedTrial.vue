<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { taskResultsSchema } from '@goblet/api/results';
import type { TrialAnswer } from '@goblet/api/trial';
import { parseTraceEvent } from '@goblet/contracts';
import { computed } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { labelPlan } from '../experiments/plan-labels';
import ConfigName from '../ui/ConfigName.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ResultBadge from './ResultBadge.vue';
import { measureTime, showCount, showDuration } from './trace-figures';
import { trialResults } from './trial-results';

/** The top of one side of a comparison: which trial it is, how it went, and choosing another. */
const props = defineProps<{
  projectId: string;
  trial: TrialAnswer;
  experimentId: string;
  side: 'left' | 'right';
}>();
const route = useRoute();
const router = useRouter();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: experiment } = useAnswer(address, experimentSchema);
const {
  data: tasks,
  failure,
  retry,
} = useAnswer(() => address() + '/results/tasks', taskResultsSchema);

const labels = computed(() => experiment.value && labelPlan(experiment.value.plan));
const place = computed(() => labels.value?.place(props.trial.config.versionId));
const trials = computed(
  () =>
    tasks.value
      ?.find((t) => t.taskVersionId === props.trial.task.versionId)
      ?.configs.find((c) => c.configVersionId === props.trial.config.versionId)?.trials ?? [],
);
const figures = computed(() => {
  const attempt = props.trial.attempts.at(-1);
  if (!attempt) return '';
  const { inputTokens, outputTokens } = attempt.totals;
  return [
    showDuration(measureTime(attempt.trace.map((event) => parseTraceEvent(event))).ownMs),
    ...(inputTokens === null || outputTokens === null
      ? []
      : [`${showCount(inputTokens + outputTokens)} tokens`]),
  ].join(', ');
});
async function change(event: Event) {
  if (event.target instanceof HTMLSelectElement)
    await router.replace({ query: { ...route.query, [props.side]: event.target.value } });
}
</script>

<template>
  <div class="stack">
    <div class="who">
      <ConfigName :name="trial.config.name" :place="place ?? (side === 'left' ? 0 : 1)"
        ><RouterLink class="name" :to="{ name: 'trial', params: { projectId, trialId: trial.id } }"
          >{{ trial.config.name }}, trial {{ trial.index }}</RouterLink
        ></ConfigName
      >
      <ResultBadge :result="trial.result" :state="trial.state" />
    </div>
    <p class="muted">{{ place === 0 ? 'Baseline. ' : '' }}{{ figures }}</p>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <FormField
      v-else-if="trials.length > 1"
      v-slot="{ field }"
      :label="side === 'left' ? 'Baseline trial' : 'Compared trial'"
    >
      <select v-bind="field" :value="trial.id" @change="change">
        <option v-for="t in trials" :key="t.id" :value="t.id">
          Trial {{ t.index }}, {{ trialResults[t.result].label }}
        </option>
      </select>
    </FormField>
  </div>
</template>

<style scoped>
.stack {
  gap: 6px;
}

.who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

select {
  max-width: min(100%, 320px);
}
</style>
