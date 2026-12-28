<script setup lang="ts">
import type { ComparisonPair } from '@goblet/api/plan';
import { followUpAnswerSchema } from '@goblet/api/experiment-options';
import type { PlannedSize } from '@goblet/api/sample-size';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { methodWords, noObservedGap, observedGapWords } from './sample-size-words';
import { useSampleSize } from './use-sample-size';

/** A new experiment on a question this one left open. Nothing is added to this one. */
const props = defineProps<{
  address: string;
  projectId: string;
  /** The size of this experiment, with the two pass rates it observed. */
  observed: PlannedSize;
  comparison: ComparisonPair;
}>();
const hasGap = computed(() => props.observed.baselinePassRate !== props.observed.expectedPassRate);
const {
  answer: size,
  failure: noSize,
  askAgain,
} = useSampleSize(
  () => props.projectId,
  () => (hasGap.value ? props.observed : undefined),
);
const gap = ref<number>();
const router = useRouter();
const { run, busy, failure } = useAction();
function plan() {
  return run(async () => {
    const next = await callApi('POST', props.address + '/follow-up', {
      answer: followUpAnswerSchema,
      body: { gapPoints: gap.value, comparison: props.comparison },
      limitMs: 120000,
    });
    await router.push({
      name: 'experiment-plan',
      params: { projectId: props.projectId, experimentId: next.id },
    });
  });
}
</script>
<template>
  <AppCard title="Follow-up experiment">
    <p>
      A follow-up is a new draft on the same question, with as many tasks and trials as the gap
      needs. Its report lists every earlier experiment and its verdicts.
    </p>
    <ErrorNote v-if="noSize"
      >{{ noSize
      }}<template #actions
        ><button class="button" type="button" @click="askAgain">Try again</button></template
      ></ErrorNote
    >
    <div v-else aria-live="polite">
      <p v-if="!hasGap">{{ noObservedGap }}</p>
      <p v-else-if="!size" class="muted">Simulating runs for the observed gap</p>
      <template v-else>
        <p>
          <b>{{ observedGapWords(size) }}</b>
        </p>
        <p class="muted">{{ methodWords(size) }}</p>
      </template>
    </div>
    <form @submit.prevent="plan">
      <FormField label="Gap to detect, points" hint="A smaller gap needs more main tasks.">
        <template #default="{ field }">
          <input
            v-bind="field"
            v-model.number="gap"
            type="number"
            min="0.000001"
            max="100"
            step="any"
            required
          />
        </template>
        <template #action>
          <button class="button" :disabled="busy">Plan follow-up</button>
        </template>
      </FormField>
    </form>
    <LoadingState v-if="busy">Working out the sample size. This can take a minute.</LoadingState>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </AppCard>
</template>
