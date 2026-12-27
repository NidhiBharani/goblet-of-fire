<script setup lang="ts">
import ReviewLabel from '../reviews/ReviewLabel.vue';
import LoadingState from '../ui/LoadingState.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import PageHead from '../ui/PageHead.vue';
import { trialSchema } from '@goblet/api/trial';
import { parseTraceEvent } from '@goblet/contracts';
import { computed, ref, watch } from 'vue';
import { networkPolicyNames } from '@goblet/api/task';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import { useChanges } from '../api/use-changes';
import StateBadge from '../ui/StateBadge.vue';
import NetworkPolicyCard from '../tasks/NetworkPolicyCard.vue';
import AttemptList from './AttemptList.vue';
import CallTotals from './CallTotals.vue';
import TrialRubric from './TrialRubric.vue';
import CheckResults from './CheckResults.vue';
import { measureTime, showCost, showCount, showDuration } from './trace-figures';
import { trialResults, trialStates } from './trial-results';
import TrialTermsCard from './TrialTermsCard.vue';
import TrialTimeline from './TrialTimeline.vue';

const props = defineProps<{ projectId: string; trialId: string }>();
const address = () => `/projects/${props.projectId}/trials/${props.trialId}`;
const { data: trial, failure, refused, readAgain } = useAnswer(address, trialSchema);
// Once it has its result or is cancelled, nothing about it changes.
const isOver = computed(() => trial.value?.result !== null || trial.value.state === 'cancelled');
useChanges(
  () => (trial.value && !isOver.value && !refused.value ? `${address()}/progress` : undefined),
  readAgain,
);

/** The attempt the person chose to see, or else the last one. */
const chosen = ref<number>();
watch(address, () => (chosen.value = undefined));
const shown = computed(() => {
  const attempts = trial.value?.attempts ?? [];
  return attempts.find(({ number }) => number === chosen.value) ?? attempts.at(-1);
});
const trace = computed(() => (shown.value?.trace ?? []).map((event) => parseTraceEvent(event)));
const figures = computed(() => {
  if (!shown.value) return '';
  const { ownMs, waitMs } = measureTime(trace.value);
  const { inputTokens, outputTokens, costUsd } = shown.value.totals;
  return [
    showDuration(ownMs),
    ...(inputTokens === null || outputTokens === null
      ? []
      : [`${showCount(inputTokens + outputTokens)} tokens`]),
    ...(costUsd === null ? [] : [showCost(costUsd)]),
    ...(waitMs === 0 ? [] : [`and ${showDuration(waitMs)} waiting on a rate limit`]),
  ].join(', ');
});
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!trial" />
  <template v-if="trial">
    <PageHead :title="`Trial ${trial.index}`">
      <template #actions
        ><ShareDialog :key="trialId" :project-id="projectId" :id="trialId" type="trial" /></template
      ><template #breadcrumb>
        <template v-if="trial.run"
          ><RouterLink
            :to="{
              name: 'experiment-results',
              params: { projectId, experimentId: trial.run.experiment.id },
              query: $route.query,
            }"
            >{{ trial.run.experiment.name }} results</RouterLink
          >
          /
        </template>
        <RouterLink :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> /
        <RouterLink
          :to="{ name: 'task', params: { projectId, versionId: trial.task.versionId } }"
          >{{ trial.task.name }}</RouterLink
        >
        / Trial {{ trial.index }}
      </template>

      <template #state
        ><span role="status">
          <StateBadge :tone="trialStates[trial.state].tone">{{
            trialStates[trial.state].label
          }}</StateBadge>
        </span></template
      >
      <span v-if="trace.length > 0" class="muted">
        <template v-if="trial.attempts.length > 1">Attempt {{ shown?.number }}: </template
        >{{ figures }}.
      </span> </PageHead
    ><ReviewLabel :review="trial.review" :project-id="projectId" />
    <section v-if="trial.result !== null" class="card outcome" aria-label="Outcome">
      <StateBadge :tone="trialResults[trial.result].tone">{{
        trialResults[trial.result].label
      }}</StateBadge>
      <span v-if="trial.attempts.at(-1)?.reason">{{ trial.attempts.at(-1)?.reason }}</span>
    </section>
    <div class="columns">
      <div class="column">
        <AttemptList
          v-if="shown && trial.attempts.length > 1"
          :shown="shown.number"
          :attempts="trial.attempts"
          @update:shown="chosen = $event"
        />
        <TrialTimeline
          :trace="trace"
          :attempt-ended="shown !== undefined && shown.state !== 'running'"
        />
      </div>
      <div class="column">
        <section v-if="trial.grade" class="card stack">
          <h2>Score {{ trial.grade.score }} of 100 · Pass mark {{ trial.grade.pass_mark }}%</h2>
          <p v-for="part in trial.grade.parts" :key="part.name">
            {{ part.name }} · Weight {{ part.weight }} {{ part.required ? '· Required' : '' }} ·
            Earned {{ part.earned }}
          </p>
          <TrialRubric
            :project-id
            :version-id="trial.scoredTaskVersionId ?? trial.task.versionId"
            v-if="trial.grade.rubric_result"
            :result="trial.grade.rubric_result"
            :model="trial.realModel"
          />
        </section>
        <CheckResults v-if="trial.checkResults.length > 0" :results="trial.checkResults" />
        <CallTotals :trial="trial" />
        <section class="card stack" aria-labelledby="versions">
          <h2 id="versions">Versions</h2>
          <dl class="values">
            <template v-if="trial.run">
              <dt>Experiment</dt>
              <dd>
                <RouterLink
                  class="link"
                  :to="{
                    name: 'experiment-run',
                    params: { projectId, experimentId: trial.run.experiment.id },
                  }"
                >
                  {{ trial.run.experiment.name }}</RouterLink>, run {{ trial.run.number }}
              </dd>
            </template>
            <dt>Config</dt>
            <dd>
              <RouterLink
                class="link"
                :to="{ name: 'config', params: { projectId, versionId: trial.config.versionId } }"
              >
                {{ trial.config.name }}, version {{ trial.config.number }}
              </RouterLink>
            </dd>
            <dt>Task</dt>
            <dd>
              <RouterLink
                class="link"
                :to="{ name: 'task', params: { projectId, versionId: trial.task.versionId } }"
              >
                {{ trial.task.name }}, version {{ trial.task.number }}
              </RouterLink>
            </dd>
          </dl>
        </section>
        <TrialTermsCard v-if="trial.terms" :terms="trial.terms" />
        <NetworkPolicyCard
          v-if="trial.networkPolicy"
          :policy="trial.networkPolicy"
          :allowed-domains="trial.allowedDomains"
        >
          <p v-if="trial.networkPolicy !== 'no_internet'" class="muted">
            A result under {{ networkPolicyNames[trial.networkPolicy] }} is less repeatable: the
            sites it reaches can change.
          </p>
        </NetworkPolicyCard>
      </div>
    </div>
  </template>
</template>

<style scoped>
.outcome {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}

/* A long result keeps to a narrow screen. */
.outcome :deep(.badge) {
  white-space: normal;
}
</style>
