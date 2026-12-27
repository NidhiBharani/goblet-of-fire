<script setup lang="ts">
import TrialSuggestions from './TrialSuggestions.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import { categoryNames } from './categories';
import FailureCategory from './FailureCategory.vue';
import TrialFiles from './TrialFiles.vue';
import DiagnosisCard from './DiagnosisCard.vue';
import { nameOfSetting } from '@goblet/api/plan-settings';
import LongText from './LongText.vue';
import LoadingState from '../ui/LoadingState.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import PageHead from '../ui/PageHead.vue';
import { trialSchema } from '@goblet/api/trial';
import { parseTraceEvent } from '@goblet/contracts';
import { computed, ref, watch } from 'vue';
import { networkPolicyNames } from '@goblet/api/task';
import { RouterLink, useRoute } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import { useChanges } from '../api/use-changes';
import StateBadge from '../ui/StateBadge.vue';
import NetworkPolicyCard from '../tasks/NetworkPolicyCard.vue';
import AttemptList from './AttemptList.vue';
import CallTotals from './CallTotals.vue';
import CheckResults from './CheckResults.vue';
import { measureTime, showCost, showCount, showDuration } from './trace-figures';
import { trialResults, trialStates } from './trial-results';
import TrialTermsCard from './TrialTermsCard.vue';
import TrialTimeline from './TrialTimeline.vue';

const props = defineProps<{ projectId: string; trialId: string }>();
const address = () => `/projects/${props.projectId}/trials/${props.trialId}`;
const route = useRoute();
const selection = computed(() => {
  const params = new URLSearchParams();
  for (const key of ['scoreVersion', 'scoring']) {
    const value = route.query[key];
    if (typeof value === 'string') params.set(key, value);
  }
  return params.size ? '?' + params.toString() : '';
});
const {
  data: trial,
  failure,
  refused,
  readAgain,
} = useAnswer(() => address() + selection.value, trialSchema);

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
              query: { ...$route.query, scoreVersion: undefined, scoring: undefined },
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
      <span
        >{{ trial.task.name }} · {{ trial.config.name }} · Memory
        {{ trial.settings.memoryMode.replaceAll('_', ' ') }}. {{ trial.memoryUnavailable }}</span
      >
      <span v-if="trace.length > 0" class="muted">
        <template v-if="trial.attempts.length > 1">Attempt {{ shown?.number }}: </template
        >{{ figures }}.
      </span>
    </PageHead>
    <ReviewLabel :review="trial.review" :project-id="projectId" />
    <div v-if="trial.run" class="card page-actions">
      <b
        >{{ route.query.scoring === 'recorded' ? 'Recorded result' : 'Trial result' }} · Score
        version {{ trial.scoreVersion ?? 1 }}</b
      >
      <RouterLink
        v-if="trial.scoredTaskVersionId"
        class="link"
        :to="{ name: 'task', params: { projectId, versionId: trial.scoredTaskVersionId } }"
        >Task used for scoring</RouterLink
      >
      <RouterLink
        v-if="selection"
        class="link"
        :to="{ query: { ...route.query, scoreVersion: undefined, scoring: undefined } }"
        >Open current trial</RouterLink
      >
    </div>
    <p v-if="trial.crossCheckId" class="card">
      Cross-check trial · Counts in no verdict.
      <RouterLink
        v-if="typeof $route.query.original === 'string' && trial.crossCheckId"
        class="link"
        :to="{
          name: 'cross-check',
          params: { projectId, trialId: $route.query.original, crossCheckId: trial.crossCheckId },
          query: { ...$route.query, original: undefined },
        }"
        >Cross-check grid</RouterLink
      >
    </p>
    <p v-for="item in trial.leftOut" :key="item.what" class="card">
      {{ item.what === 'changed_files' ? 'Changed files' : 'Tool output' }} left out by
      {{ nameOfSetting(item.setting) }} ({{ item.value.replaceAll('_', ' ') }}).
    </p>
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
          :key="trialId + '-' + String(shown?.number)"
          :cut-off-after="shown?.cutOffAfter ?? null"
          :steps="shown?.steps"
          :trace="trace"
          :attempt-ended="shown !== undefined && shown.state !== 'running'"
        />
        <section v-if="shown?.output?.finalAnswer" class="card stack">
          <h2>Final answer</h2>
          <LongText :text="shown.output.finalAnswer" />
        </section>
      </div>
      <div class="column">
        <CheckResults :project-id :trial="trial" />
        <section v-if="trial.category" class="card stack" aria-label="Failure category">
          <h2>Failure category</h2>
          <span v-if="selection || trial.demo">{{ categoryNames[trial.category] }}</span>
          <FailureCategory
            v-else
            :key="trialId"
            :project-id="projectId"
            :trial-id="trialId"
            :category="trial.category"
            :suggestion="trial.suggestion"
            @saved="readAgain"
          />
        </section>
        <TrialSuggestions
          v-if="
            !trial.demo &&
            !selection &&
            trial.result?.startsWith('failed_') &&
            !trial.diagnoses.length
          "
          :key="trialId"
          :project-id
          :trial-id
          @saved="readAgain"
        />
        <DiagnosisCard
          v-if="
            trial.result?.startsWith('failed_') ||
            trial.category ||
            trial.diagnoses.length ||
            trial.crossChecks.length
          "
          :snapshot="!!selection || !!trial.demo"
          :key="trialId"
          :trial="trial"
          :project-id="projectId"
          @saved="readAgain"
        />
        <TrialFiles
          v-if="!trial.demo && isOver && trial.result && shown === trial.attempts.at(-1)"
          :address="address()"
        />
        <section
          v-else-if="shown?.output && !trial.leftOut.some((item) => item.what === 'changed_files')"
          class="card stack"
        >
          <h2>Attempt files</h2>
          <p
            v-if="!shown.output.changedFiles.length && !shown.output.removedFiles.length"
            class="muted"
          >
            No changes
          </p>
          <p v-for="file in shown.output.changedFiles" :key="file.path" class="mono">
            {{ file.path }}
          </p>
          <p v-for="path in shown.output.removedFiles" :key="path" class="mono">
            {{ path }} · Removed
          </p>
        </section>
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
