<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import { MOST_TRIALS, reportAnswer } from './report';

/** Adds the two compared trials to the selected trials of the report draft, and opens it. */
const props = defineProps<{ projectId: string; experimentId: string; trialIds: string[] }>();
const session = useSession();
const router = useRouter();
const address = computed(() => `/projects/${props.projectId}/experiments/${props.experimentId}`);
const { data: experiment } = useAnswer(() => address.value, experimentSchema);
const mayAdd = computed(
  () =>
    experiment.value?.state === 'completed' &&
    holds(session.value, 'report.edit', props.projectId, experiment.value.owner.id),
);
const { run, busy, failure } = useAction();
/** How many trials the report would have, when that is too many. */
const tooMany = ref<number>();
watch(
  () => props.trialIds.join(),
  () => {
    tooMany.value = undefined;
  },
);
const report = computed(() => ({
  name: 'experiment-report',
  params: { projectId: props.projectId, experimentId: props.experimentId },
}));

const add = () =>
  run(async () => {
    tooMany.value = undefined;
    const path = address.value + '/report';
    const { recommendation, conclusion, notes, chosenTrialIds } = await callApi('GET', path, {
      answer: reportAnswer,
    });
    const chosen = [...new Set([...chosenTrialIds, ...props.trialIds])];
    if (chosen.length > MOST_TRIALS) {
      tooMany.value = chosen.length;
      return;
    }
    await callApi('PUT', path, {
      body: { recommendation, conclusion, notes, chosenTrialIds: chosen },
      answer: reportAnswer,
    });
    // The report page starts its form from what it read last, which has not got these trials.
    queryClient.removeQueries({
      predicate: ({ queryKey }) => String(queryKey[1]).startsWith(path),
    });
    await router.push({ ...report.value, query: { version: 'draft' } });
  });
</script>

<template>
  <div v-if="mayAdd" class="stack">
    <button class="button primary" type="button" :disabled="busy" @click="add">
      Add to report
    </button>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <ErrorNote v-else-if="tooMany"
      >A report holds at most {{ MOST_TRIALS }} selected trials. This one would have
      {{ tooMany }}.<template #actions
        ><RouterLink class="link" :to="report">Report</RouterLink></template
      ></ErrorNote
    >
  </div>
</template>

<style scoped>
.stack {
  align-items: flex-end;
}

.stack > .button {
  align-self: auto;
}

@media (max-width: 860px) {
  .stack {
    align-items: flex-start;
  }
}
</style>
