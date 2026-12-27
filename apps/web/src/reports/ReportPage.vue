<script setup lang="ts">
import DecisionCard from './DecisionCard.vue';
import ActionNote from '../ui/ActionNote.vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { experimentSchema } from '@goblet/api/experiment';
import type { ReportText } from '@goblet/api/report';
import { useSession, holds } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { showMoment } from '../experiments/show-moment';
import { trialResults } from '../trials/trial-results';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import ExperimentTabs from '../experiments/ExperimentTabs.vue';
import OverridesCard from '../experiments/OverridesCard.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import AppCard from '../ui/AppCard.vue';
import StateBadge from '../ui/StateBadge.vue';
import PageHead from '../ui/PageHead.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import EmptyState from '../ui/EmptyState.vue';
import FormField from '../ui/FormField.vue';
import ReportResults from './ReportResults.vue';
import TrialPicker from './TrialPicker.vue';
import { reportAnswer, configName } from './report';
const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession(),
  route = useRoute(),
  router = useRouter();
const { choice, query } = useAwaitingDiagnosis();
const address = computed(
  () => '/projects/' + props.projectId + '/experiments/' + props.experimentId,
);
const version = computed(() =>
  typeof route.query.version === 'string' ? route.query.version : '',
);
const form = computed(() => '?awaiting-diagnosis=' + choice.value);
const base = computed(() => address.value + '/report');
const { data: experiment, failure: problem } = useAnswer(() => address.value, experimentSchema);
const {
  data: report,
  readAgain,
  failure,
  refused,
} = useAnswer(
  () =>
    base.value +
    (version.value ? '/versions/' + encodeURIComponent(version.value) : '') +
    form.value,
  reportAnswer,
);
const mayEdit = computed(() =>
  holds(session.value, 'report.edit', props.projectId, experiment.value?.owner.id),
);
const { run, busy, notice, failure: saveError } = useAction();
const draft = ref<ReportText>();
watch(address, () => {
  draft.value = undefined;
});
watch(
  report,
  (r) => {
    if (r?.state === 'draft' && !draft.value) {
      const { recommendation, conclusion, notes, chosenTrialIds } = r;
      draft.value = { recommendation, conclusion, notes, chosenTrialIds: [...chosenTrialIds] };
    }
  },
  { immediate: true },
);
const ready = computed(
  () => experiment.value?.state === 'completed' && report.value?.results.state === 'worked out',
);
const trials = computed(() => ({
  path: address.value + '/trials',
  query: {
    ...query.value,
    scoring: 'recorded',
    scoreVersion:
      report.value?.results.state === 'worked out'
        ? (report.value.results.scoreVersion ?? 1)
        : undefined,
  },
}));
const latest = computed(() => report.value?.latestVersion ?? report.value?.number ?? 0);
function save(publish: boolean) {
  return run(async () => {
    const path = base.value;
    await callApi('PUT', path + form.value, { body: draft.value, answer: reportAnswer });
    if (!publish) return 'Draft saved.';
    const saved = await callApi('POST', path + '/publish' + form.value, { answer: reportAnswer });
    if (path === base.value) {
      await router.push({ query: { ...query.value, version: saved.number } });
      draft.value = undefined;
    }
  });
}
</script>
<template>
  <PageHead :title="report?.name ?? experiment?.name ?? 'Report'">
    <template #breadcrumb
      ><RouterLink :to="'/projects/' + projectId + '/experiments'">Experiments</RouterLink> /
      Report</template
    >
    <template v-if="report"
      ><StateBadge v-if="report.number" tone="neutral" sign="locked"
        >Published · version {{ report.number }}</StateBadge
      ><StateBadge v-else tone="neutral">Draft</StateBadge>
      <span v-if="report.publishedAt" class="muted">{{
        showMoment(report.publishedAt)
      }}</span></template
    >
    <template #actions>
      <div v-if="report" class="page-actions">
        <template v-if="report.number">
          <RouterLink v-if="mayEdit" class="button" :to="{ query }">Edit draft</RouterLink>
          <ShareDialog
            :key="report.number"
            :project-id
            type="report"
            :id="experimentId"
            :version="report.number"
          />
          <template v-if="holds(session, 'result.export', projectId)">
            <a
              v-for="format in ['json', 'csv']"
              :key="format"
              class="button"
              :href="'/api' + address + '/export' + form + '&format=' + format"
              download
              >Download {{ format.toUpperCase() }}</a
            >
          </template></template
        >
        <template v-else-if="mayEdit && draft">
          <button class="button" :disabled="busy" @click="save(false)">Save draft</button>
          <button
            class="button primary"
            :disabled="
              busy ||
              !ready ||
              !draft.recommendation.trim() ||
              !draft.conclusion.trim() ||
              draft.chosenTrialIds.length < Math.min(2, report.n.trials)
            "
            @click="save(true)"
          >
            Publish
          </button>
          <ActionNote :failure="saveError" :notice />
        </template>
      </div> </template
  ></PageHead>
  <ExperimentTabs :project-id :experiment-id started />
  <EmptyState v-if="refused && !version && !problem" title="No published report yet"
    >The report will appear here when the owner publishes it.</EmptyState
  >
  <ErrorNote v-else-if="failure || problem">{{ failure || problem }}</ErrorNote>
  <LoadingState v-else-if="!report || !experiment" />
  <template v-else>
    <div class="toolbar">
      <AwaitingDiagnosisFilter />
      <RouterLink
        v-for="n in latest"
        :key="n"
        class="link"
        :to="{ query: { ...query, version: n } }"
        >Version {{ n }}</RouterLink
      >
      <RouterLink v-if="version && !mayEdit" class="link" :to="{ query }">Latest report</RouterLink>
    </div>
    <div class="columns">
      <div class="column">
        <AppCard v-if="report.number" title="Recommendation"
          ><strong class="quoted">{{ report.recommendation }}</strong>
          <p class="quoted">{{ report.conclusion }}</p></AppCard
        >
        <ReportResults :report :trials />
        <template v-if="report.number">
          <AppCard title="Evidence">
            <RouterLink
              v-for="t in report.chosenTrials"
              :key="t.id"
              class="link"
              :to="{ name: 'trial', params: { projectId, trialId: t.id }, query: trials.query }"
              >{{ t.name }} · {{ configName(report, t.configVersionId) }} · Trial {{ t.index }}
              {{ t.result ? trialResults[t.result].label : '' }}</RouterLink
            >
            <RouterLink class="link" :to="trials">All trials</RouterLink>
          </AppCard>
          <AppCard v-if="report.notes" title="Notes"
            ><p class="quoted">{{ report.notes }}</p></AppCard
          >
        </template>
        <TrialPicker
          v-else-if="ready && draft && mayEdit"
          :report
          :address
          v-model="draft.chosenTrialIds"
        />
      </div>
      <div class="column">
        <AppCard v-if="!report.number && draft && mayEdit" title="Conclusion">
          <FormField label="Recommendation" v-slot="{ field }">
            <textarea v-bind="field" v-model="draft.recommendation" rows="3" required />
          </FormField>
          <FormField label="Conclusion" v-slot="{ field }">
            <textarea v-bind="field" v-model="draft.conclusion" rows="5" required />
          </FormField>
          <FormField label="Notes" v-slot="{ field }">
            <textarea v-bind="field" v-model="draft.notes" rows="3" />
          </FormField>
          <p v-if="!ready" class="muted">
            Publication requires a completed experiment and its results.
          </p>
        </AppCard>
        <DecisionCard
          v-if="report.number && !report.demo"
          :key="base + report.number"
          :report
          :project-id
          :base
          @saved="readAgain"
        />
        <AppCard title="Confidence and limitations">
          <div v-for="l in report.limitations" :key="l.code">
            <StateBadge :tone="l.limits ? 'warn' : 'neutral'">{{
              l.limits ? 'Limitation' : 'Checked'
            }}</StateBadge>
            <RouterLink
              class="link"
              :to="{
                path: trials.path,
                query: {
                  ...trials.query,
                  'counts-as': l.code === 'trials_not_scored' ? 'not-scored' : undefined,
                  main: l.code === 'few_tasks' ? 'true' : undefined,
                },
              }"
              >{{ l.words }}</RouterLink
            >
          </div>
        </AppCard>
        <OverridesCard :overrides="report.overrides" :trials />
      </div>
    </div>
  </template>
</template>
