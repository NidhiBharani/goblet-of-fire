<script setup lang="ts">
import EvaluatedSettings from '../experiments/EvaluatedSettings.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import { categoryNames } from './categories';
import FailureCategory from './FailureCategory.vue';
import DiagnosisCard from './DiagnosisCard.vue';
import { nameOfSetting } from '@goblet/api/plan-settings';
import LongText from './LongText.vue';
import LoadingState from '../ui/LoadingState.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import PageHead from '../ui/PageHead.vue';
import { trialSchema } from '@goblet/api/trial';
import { parseTraceEvent } from '@goblet/contracts';
import { computed, ref, watch, watchPostEffect, useTemplateRef } from 'vue';
import { networkPolicyNames } from '@goblet/api/task';
import { RouterLink, useRoute } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import { useAnswer } from '../api/use-answer';
import { useChanges } from '../api/use-changes';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import { configVersionName, harnessBuild, plainWords } from '../ui/words';
import ResultBadge from './ResultBadge.vue';
import NetworkPolicyCard from '../tasks/NetworkPolicyCard.vue';
import AttemptList from './AttemptList.vue';
import CallTotals from './CallTotals.vue';
import CheckResults from './CheckResults.vue';
import ComparePassing from './ComparePassing.vue';
import TaskTrials from './TaskTrials.vue';
import { measureTime, showCost, showCount, showDuration } from './trace-figures';
import TrialTermsCard from './TrialTermsCard.vue';
import TrialFiles from './TrialFiles.vue';
import TrialSuggestions from './TrialSuggestions.vue';
import TrialSteps from './TrialSteps.vue';
import TrialTimeline from './TrialTimeline.vue';

const props = defineProps<{ projectId: string; trialId: string }>();
const address = () => `/projects/${props.projectId}/trials/${props.trialId}`;
const route = useRoute();
const tracePanel = useTemplateRef<HTMLElement>('tracePanel');
watchPostEffect(() => {
  if (route.hash === '#trace') tracePanel.value?.scrollIntoView();
});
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
  retry,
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
const combined = computed(() => (trial.value?.grading.assessments?.length ?? 0) > 1);
const changedFiles = computed(() => {
  const output = shown.value?.output;
  if (!output || trial.value?.leftOut.some(({ what }) => what === 'changed_files'))
    return undefined;
  return [
    ...output.changedFiles.map(({ path }) => ({ path, removed: false })),
    ...output.removedFiles.map((path) => ({ path, removed: true })),
  ];
});
/** What stood in the files is kept for the last attempt alone. */
const hasFileContents = computed(
  () => !!trial.value?.result && !trial.value.demo && shown.value === trial.value.attempts.at(-1),
);
const failed = computed(() => trial.value?.result?.startsWith('failed_'));
const trace = computed(() => (shown.value?.trace ?? []).map((event) => parseTraceEvent(event)));
const figures = computed(() => {
  if (!shown.value || !trace.value.length) return '';
  const { ownMs, waitMs } = measureTime(trace.value);
  const { inputTokens, cachedInputTokens, outputTokens, costUsd } = shown.value.totals;
  return [
    showDuration(ownMs),
    ...(inputTokens === null || outputTokens === null
      ? []
      : [`${showCount(inputTokens + outputTokens)} tokens`]),
    ...(cachedInputTokens == null ? [] : [`${showCount(cachedInputTokens)} cached input`]),
    ...(costUsd === null ? [] : [showCost(costUsd)]),
    ...(waitMs === 0 ? [] : [`and ${showDuration(waitMs)} waiting on a rate limit`]),
  ].join(', ');
});
/** What the trial ran with, and what the shown attempt took. */
const context = computed(() => {
  if (!trial.value) return '';
  const { config, settings, memoryUnavailable, attempts } = trial.value;
  const attempt = attempts.length > 1 ? `Attempt ${String(shown.value?.number)}: ` : '';
  return [
    `${config.name}, memory ${plainWords(settings.memoryMode)}.`,
    ...(memoryUnavailable ? [memoryUnavailable] : []),
    ...(figures.value ? [`${attempt}${figures.value}.`] : []),
  ].join(' ');
});
</script>

<template>
  <PageFailure v-if="failure && !trial" title="Trial" :retry
    ><template #breadcrumb
      ><RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink></template
    >{{ failure }}</PageFailure
  >
  <ErrorNote v-else-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!trial" />
  <template v-if="trial">
    <PageHead :title="`Trial ${trial.index}`">
      <template #actions>
        <div class="page-actions">
          <ShareDialog :id="trialId" :key="trialId" :project-id="projectId" type="trial" />
          <ComparePassing
            v-if="failed && trial.run && !selection && !trial.demo"
            :project-id
            :trial
            :experiment-id="trial.run.experiment.id"
          />
        </div>
      </template>
      <template #breadcrumb>
        <template v-if="trial.run"
          ><RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
          <RouterLink
            :to="{
              name: 'experiment-results',
              params: { projectId, experimentId: trial.run.experiment.id },
              query: {
                ...route.query,
                task: route.query.task ?? trial.task.versionId,
                config: route.query.config ?? trial.config.versionId,
                scoreVersion: undefined,
                scoring: undefined,
              },
            }"
            >{{ trial.run.experiment.name }}</RouterLink
          >
        </template>
        <RouterLink v-else :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> /
        <RouterLink
          :to="{ name: 'task', params: { projectId, versionId: trial.task.versionId } }"
          >{{ trial.task.name }}</RouterLink
        >
      </template>

      <template #state
        ><span role="status"><ResultBadge :result="trial.result" :state="trial.state" /></span
      ></template>
      <span class="muted">{{ context }}</span>
    </PageHead>
    <AppNote v-if="selection">
      {{ route.query.scoring === 'recorded' ? 'Recorded result' : 'Trial result' }}, score version
      {{ trial.scoreVersion ?? 1 }}. The current result can differ.
      <template #actions
        ><RouterLink
          class="link"
          :to="{ query: { ...route.query, scoreVersion: undefined, scoring: undefined } }"
          >Open current trial</RouterLink
        ></template
      >
    </AppNote>
    <AppNote v-if="trial.crossCheckId">
      Cross-check trial. Counts in no verdict.
      <template v-if="typeof $route.query.original === 'string'" #actions
        ><RouterLink
          class="link"
          :to="{
            name: 'cross-check',
            params: { projectId, trialId: $route.query.original, crossCheckId: trial.crossCheckId },
            query: { ...$route.query, original: undefined },
          }"
          >Cross-check grid</RouterLink
        ></template
      >
    </AppNote>
    <AppNote v-for="item in trial.leftOut" :key="item.what">
      {{ item.what === 'changed_files' ? 'Changed files' : 'Tool output' }} left out by
      {{ nameOfSetting(item.setting) }} ({{ plainWords(item.value) }}).
    </AppNote>
    <div class="trial">
      <!-- The verdict on the trial comes first where there is one column. -->
      <div class="column result">
        <CheckResults :trial :combined />
        <AppCard v-if="trial.category" title="Failure category">
          <p v-if="selection || trial.demo">{{ categoryNames[trial.category] }}</p>
          <FailureCategory
            v-else
            :key="trialId"
            :project-id="projectId"
            :trial-id="trialId"
            :category="trial.category"
            :suggestion="trial.suggestion"
            @saved="readAgain"
          />
        </AppCard>
        <TrialSuggestions
          v-if="failed && !trial.diagnoses.length && !selection && !trial.demo"
          :key="trialId"
          :project-id
          :trial-id
          @saved="readAgain"
        />
        <DiagnosisCard
          v-if="failed || trial.category || trial.diagnoses.length || trial.crossChecks.length"
          :key="trialId"
          :snapshot="!!selection || !!trial.demo"
          :trial="trial"
          :project-id="projectId"
          @saved="readAgain"
        />
        <TaskTrials v-if="trial.run" :project-id :trial :experiment-id="trial.run.experiment.id" />
      </div>
      <div class="column course">
        <AttemptList
          v-if="shown && trial.attempts.length > 1"
          :shown="shown.number"
          :attempts="trial.attempts"
          @update:shown="chosen = $event"
        />
        <TrialSteps
          v-if="combined"
          :key="trialId + '-' + String(shown?.number)"
          :trial
          :attempt="shown"
          :trace
        />
        <AppCard v-else-if="shown?.output?.finalAnswer" title="Final answer">
          <LongText :text="shown.output.finalAnswer" />
        </AppCard>
        <div id="trace" ref="tracePanel">
          <TrialTimeline
            :key="trialId + '-' + String(shown?.number)"
            :cut-off-after="shown?.cutOffAfter ?? null"
            :steps="shown?.steps"
            :trace="trace"
            :attempt-ended="shown !== undefined && shown.state !== 'running'"
          />
        </div>
      </div>
      <div class="column">
        <TrialFiles v-if="changedFiles && hasFileContents" :address="address()" />
        <AppCard v-else-if="changedFiles" title="Changed files">
          <p v-if="!changedFiles.length" class="muted">No changes</p>
          <p v-for="{ path, removed } in changedFiles" :key="path" class="path">
            <span class="mono">{{ path }}</span>{{ ' '
            }}<span v-if="removed" class="muted">removed</span>
          </p>
        </AppCard>
        <CallTotals :trial="trial" />
        <AppCard title="Versions">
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
              <EvaluatedSettings
                v-if="
                  trial.config.modelConfigVersionId &&
                  trial.config.harnessConfigVersionId &&
                  trial.harnessSettings
                "
                :project-id
                :model-id="trial.config.modelConfigVersionId"
                :harness-id="trial.config.harnessConfigVersionId"
                :model="trial.settings"
                :harness="trial.harnessSettings"
              />
              <template v-else>{{ configVersionName(trial.config) }}</template>
            </dd>
            <template v-if="trial.harness">
              <dt>Harness build</dt>
              <dd>{{ harnessBuild(trial.harness) }}</dd>
            </template>
            <dt>Task</dt>
            <dd>
              <RouterLink
                class="link"
                :to="{ name: 'task', params: { projectId, versionId: trial.task.versionId } }"
              >
                {{ trial.task.name }}, version {{ trial.task.number }}
              </RouterLink>
            </dd>
            <dt>Task review</dt>
            <dd><ReviewLabel :review="trial.review" :project-id="projectId" /></dd>
            <template v-if="trial.run">
              <dt>Scoring</dt>
              <dd>
                Score version {{ trial.scoreVersion ?? 1
                }}<template v-if="trial.scoredTaskVersionId"
                  >,
                  <RouterLink
                    class="link"
                    :to="{
                      name: 'task',
                      params: { projectId, versionId: trial.scoredTaskVersionId },
                    }"
                    >task used for scoring</RouterLink
                  ></template
                >
              </dd>
            </template>
            <template v-if="trial.realModel">
              <dt>Judge</dt>
              <dd>{{ trial.realModel }}</dd>
            </template>
          </dl>
        </AppCard>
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
/* What the trial did on the left, and its result and its details under each other on the right. */
.trial {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  align-items: start;
  gap: 14px;
}

.course {
  grid-row: 1 / 3;
  grid-column: 1;
}

.result {
  grid-column: 2;
}

.path {
  overflow-wrap: anywhere;
}

@media (max-width: 860px) {
  .trial {
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
