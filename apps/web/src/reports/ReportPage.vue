<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import type { ReportText } from '@goblet/api/report';
import { hashKey } from '@tanstack/vue-query';
import { computed, provide, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import ExperimentTabs from '../experiments/ExperimentTabs.vue';
import OverridesCard from '../experiments/OverridesCard.vue';
import { labelPlan } from '../experiments/plan-labels';
import { showMoment } from '../experiments/show-moment';
import ShareDialog from '../sharing/ShareDialog.vue';
import { trialResults } from '../trials/trial-results';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import DecisionCard from './DecisionCard.vue';
import EvidenceLink from './EvidenceLink.vue';
import ExportLinks from './ExportLinks.vue';
import { reportAnswer } from './report';
import ReportFigures from './ReportFigures.vue';
import ReportLimitations from './ReportLimitations.vue';
import ReportResults from './ReportResults.vue';
import ReportSetup from './ReportSetup.vue';
import TrialPicker from './TrialPicker.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession(),
  route = useRoute(),
  router = useRouter();
const { choice, query } = useAwaitingDiagnosis();
const address = computed(
  () => '/projects/' + props.projectId + '/experiments/' + props.experimentId,
);
/** The published version asked for, `draft`, or nothing: then the page chooses. */
const version = computed(() =>
  typeof route.query.version === 'string' ? route.query.version : '',
);
const numbered = computed(() => (version.value === 'draft' ? '' : version.value));
const form = computed(() => '?awaiting-diagnosis=' + choice.value);
const base = computed(() => address.value + '/report');
const {
  data: experiment,
  failure: problem,
  retry: retryExperiment,
} = useAnswer(() => address.value, experimentSchema);
const {
  data: report,
  fresh,
  failure,
  retry,
  refused,
  readAgain,
} = useAnswer(
  () =>
    base.value +
    (numbered.value ? '/versions/' + encodeURIComponent(numbered.value) : '') +
    form.value,
  reportAnswer,
);
const mayEdit = computed(() =>
  holds(session.value, 'report.edit', props.projectId, experiment.value?.owner.id),
);
const { run, busy, notice, failure: saveError } = useAction();
const draft = ref<ReportText>();
/** The draft as it would be published. */
const preview = ref(false);
watch(address, () => {
  draft.value = undefined;
  preview.value = false;
});
watch(version, () => {
  preview.value = false;
});
// An earlier read of the draft can lack what was saved since, and saving it again would undo that.
watch(
  [report, fresh],
  ([r, isFresh]) => {
    if (r?.state === 'draft' && isFresh && !draft.value) {
      const { recommendation, conclusion, notes, chosenTrialIds } = r;
      draft.value = { recommendation, conclusion, notes, chosenTrialIds: [...chosenTrialIds] };
    }
  },
  { immediate: true },
);
const labels = computed(() => report.value && labelPlan(report.value.setup));
const results = computed(() =>
  report.value?.results.state === 'worked out' ? report.value.results : undefined,
);
provide(
  'comparisonScore',
  computed(() => (results.value ? '1' : undefined)),
);
const awaiting = computed(() => results.value?.awaitingDiagnosis ?? 0);
const latest = computed(() => report.value?.latestVersion ?? report.value?.number ?? 0);
const isDraft = computed(() => report.value?.number === null);
const {
  data: published,
  failure: publishedFailure,
  retry: retryPublished,
} = useAnswer(
  () =>
    isDraft.value && latest.value
      ? base.value + '/versions/' + String(latest.value) + form.value
      : undefined,
  reportAnswer,
);
/** What the draft, with what is entered here, has that the latest published version does not. */
const changed = computed((): 'text' | 'results' | 'nothing' | undefined => {
  const now = report.value,
    last = published.value;
  if (!isDraft.value || !fresh.value || !now || last?.number !== latest.value) return undefined;
  if (hashKey(written(draft.value ?? now)) !== hashKey(written(last))) return 'text';
  return hashKey([now.results]) === hashKey([last.results]) ? 'nothing' : 'results';
});
function written({ recommendation, conclusion, notes, chosenTrialIds }: ReportText) {
  return [...[recommendation, conclusion, notes].map((s) => s.trim()), chosenTrialIds.toSorted()];
}
const sinceLatest = computed(() => {
  const since = ' since version ' + String(latest.value);
  if (!latest.value) return 'Report, version 1';
  if (!changed.value) return '';
  return (
    { text: 'Changed', results: 'Results changed', nothing: 'No changes' }[changed.value] + since
  );
});
/** Without a version in the address, the page opens the draft only when it has something new. */
const choosing = computed(() => isDraft.value && !version.value);
watch(
  [choosing, fresh, changed, latest],
  async () => {
    if (!choosing.value || !fresh.value || (latest.value && !changed.value)) return;
    await router.replace({
      query: { ...query.value, version: changed.value === 'nothing' ? latest.value : 'draft' },
    });
  },
  { immediate: true },
);
const writing = computed(() => isDraft.value && mayEdit.value && !preview.value);

const trialsNeeded = computed(() => Math.min(2, report.value?.n.trials ?? 2));
/** What the API asks of a report before it is published, as it reads once met and while it is missing. */
const conditions = computed(() => {
  const text = draft.value;
  const trials = text?.chosenTrialIds.length ?? 0;
  return [
    ...(latest.value
      ? [
          {
            met: !!changed.value && changed.value !== 'nothing',
            words: sinceLatest.value,
            missing: 'Changes since version ' + String(latest.value),
          },
        ]
      : []),
    {
      met: experiment.value?.state === 'completed' && !!results.value,
      words: 'Experiment completed, with results',
      missing: 'Results of the completed experiment',
    },
    {
      met: trials >= trialsNeeded.value,
      words: `${counted(trialsNeeded.value, 'trial')} selected`,
      missing: `Trials to read, ${String(trials)} of ${String(trialsNeeded.value)} selected`,
    },
    {
      met: !!text?.recommendation.trim(),
      words: 'Recommendation written',
      missing: 'Recommendation',
    },
    { met: !!text?.conclusion.trim(), words: 'Conclusion written', missing: 'Conclusion' },
  ];
});
const publishable = computed(() => conditions.value.every(({ met }) => met));

async function saveDraft() {
  await callApi('PUT', base.value + form.value, { body: draft.value, answer: reportAnswer });
  await readAgain();
}
const save = () =>
  run(async () => {
    await saveDraft();
    return 'Draft saved.';
  });
const show = () =>
  run(async () => {
    await saveDraft();
    preview.value = true;
  });
const publish = () =>
  run(async () => {
    const path = base.value;
    await callApi('PUT', path + form.value, { body: draft.value, answer: reportAnswer });
    const saved = await callApi('POST', path + '/publish' + form.value, { answer: reportAnswer });
    if (path === base.value) {
      await router.push({ query: { ...query.value, version: saved.number } });
      draft.value = undefined;
    }
  });
</script>

<template>
  <PageHead :title="report?.name ?? experiment?.name ?? 'Report'">
    <template #breadcrumb
      ><RouterLink :to="'/projects/' + projectId + '/experiments'">Experiments</RouterLink> /
      {{ report?.name ?? experiment?.name ?? 'Report' }}</template
    >
    <template v-if="report && !choosing" #state
      ><StateBadge v-if="experiment?.demo" tone="neutral" sign="locked"
        >Demo · canned model</StateBadge
      ><StateBadge v-if="report.number" tone="neutral" sign="locked"
        >Published · version {{ report.number }}</StateBadge
      ><StateBadge v-else tone="neutral" sign="waiting">Draft</StateBadge></template
    >
    <span v-if="report?.publishedAt" class="muted"
      >{{ showMoment(report.publishedAt) }}, by {{ report.publishedBy }}</span
    >
    <span v-else-if="report && !choosing" class="muted">{{ sinceLatest }}</span>
    <template #actions>
      <div v-if="report && !choosing" class="page-actions">
        <template v-if="report.number">
          <RouterLink v-if="mayEdit" class="button" :to="{ query: { ...query, version: 'draft' } }"
            >Edit draft</RouterLink
          >
          <ShareDialog
            :key="report.number"
            :id="experimentId"
            :project-id
            type="report"
            :version="report.number"
          />
        </template>
        <template v-else-if="mayEdit && draft">
          <button v-if="preview" class="button" type="button" @click="preview = false">
            Edit draft
          </button>
          <template v-else>
            <button class="button" type="button" :disabled="busy" @click="save">Save draft</button>
            <button class="button" type="button" :disabled="busy" @click="show">Preview</button>
          </template>
          <button
            class="button primary"
            type="button"
            :disabled="busy || !publishable"
            @click="publish"
          >
            Publish
          </button>
        </template>
      </div>
    </template></PageHead
  >
  <ExperimentTabs :project-id :experiment-id started />
  <ActionNote :failure="saveError" :notice />
  <EmptyState v-if="refused && !numbered && !problem" title="No published report yet"
    >The report will appear here when the owner publishes it.</EmptyState
  >
  <ErrorNote
    v-else-if="failure || problem || publishedFailure"
    what="Report"
    :retry="[retry, retryExperiment, retryPublished]"
    >{{ failure || problem || publishedFailure }}</ErrorNote
  >
  <LoadingState v-else-if="!report || !experiment || !labels || choosing" />
  <template v-else>
    <div class="toolbar screen-only">
      <AwaitingDiagnosisFilter link-trials :count="awaiting" />
      <nav v-if="latest > 1 || (latest && !report.number)" class="toolbar" aria-label="Versions">
        <span class="muted">Published</span>
        <RouterLink
          v-for="n in latest"
          :key="n"
          class="version"
          :aria-current="n === report.number ? 'page' : undefined"
          :to="{ query: { ...query, version: n } }"
          >Version {{ n }}</RouterLink
        >
      </nav>
      <RouterLink v-if="numbered && !mayEdit" class="link" :to="{ query }"
        >Latest report</RouterLink
      >
    </div>
    <AppNote v-if="awaiting && choice === 'left-out'"
      >{{ counted(awaiting, 'trial') }} awaiting diagnosis {{ awaiting === 1 ? 'is' : 'are' }} left
      out of every figure on this page.</AppNote
    >
    <template v-if="!writing">
      <AppCard title="Recommendation">
        <p class="recommendation">{{ report.recommendation || 'Not written yet' }}</p>
        <p v-if="report.conclusion" class="text">{{ report.conclusion }}</p>
      </AppCard>
      <ReportResults :report :labels />
      <ReportSetup :report :labels :project-id />
    </template>
    <div class="columns">
      <div class="column">
        <template v-if="writing">
          <ReportResults :report :labels />
          <ReportSetup :report :labels :project-id />
          <TrialPicker
            v-if="experiment.state === 'completed' && results && draft"
            v-model="draft.chosenTrialIds"
            :labels
            :address
          />
          <AppCard v-if="draft" title="Conclusion">
            <FormField
              v-slot="{ field }"
              label="Recommendation"
              hint="What to do, in one sentence."
            >
              <textarea v-bind="field" v-model="draft.recommendation" rows="2" required />
            </FormField>
            <FormField v-slot="{ field }" label="Conclusion" hint="What the results show.">
              <textarea v-bind="field" v-model="draft.conclusion" rows="4" required />
            </FormField>
            <FormField v-slot="{ field }" label="Notes">
              <textarea v-bind="field" v-model="draft.notes" rows="3" />
            </FormField>
          </AppCard>
        </template>
        <ReportFigures :report :labels />
        <template v-if="!writing">
          <AppCard v-if="report.notes" title="Notes"
            ><p class="text">{{ report.notes }}</p></AppCard
          >
          <AppCard title="Evidence">
            <ul class="rows">
              <li v-for="t in report.chosenTrials" :key="t.id" class="split">
                <span
                  ><RouterLink
                    class="link"
                    :to="{
                      name: 'trial',
                      params: { projectId, trialId: t.id },
                      query: {
                        ...query,
                        scoring: 'recorded',
                        scoreVersion: t.scoreVersion ?? results?.scoreVersion ?? 1,
                      },
                    }"
                    >{{ experiment.demo ? 'Demo · ' : '' }}{{ t.name }}</RouterLink
                  >
                  <span class="muted block"
                    >{{ labels.name(t.configVersionId) }}, trial {{ t.index }}</span
                  ></span
                >
                <StateBadge v-if="t.result" :tone="trialResults[t.result].tone">{{
                  trialResults[t.result].label
                }}</StateBadge>
              </li>
              <li>
                <EvidenceLink>All {{ counted(report.n.trials, 'trial') }}</EvidenceLink>
              </li>
            </ul>
            <div class="page-actions"><ExportLinks :project-id :experiment-id original /></div>
          </AppCard>
        </template>
      </div>
      <div class="column">
        <AppCard v-if="writing" title="Publication">
          <ul class="stack conditions">
            <li v-for="{ met, words, missing } in conditions" :key="words">
              <StateLine :tone="met ? 'good' : 'neutral'" :state="met ? undefined : 'Missing'">{{
                met ? words : missing
              }}</StateLine>
            </li>
          </ul>
          <p class="muted">A published version never changes. An update makes a new one.</p>
        </AppCard>
        <DecisionCard
          v-if="report.number && !report.demo"
          :key="base + report.number"
          :report
          :labels
          :project-id
          :base
          @saved="readAgain"
        />
        <ReportLimitations :project-id :report />
        <OverridesCard :overrides="report.overrides" />
      </div>
    </div>
  </template>
</template>

<style scoped>
.recommendation {
  font-size: 15px;
  font-weight: 600;
}

.recommendation,
.text {
  max-width: 90ch;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.block {
  display: block;
}

.conditions {
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.version {
  color: var(--accent);
  font-weight: 500;
}

.version[aria-current] {
  color: var(--text);
  font-weight: 600;
}

@media (max-width: 860px) {
  .version {
    padding: 12px 0;
  }
}
</style>
