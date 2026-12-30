<script setup lang="ts">
import { projectBudgetSchema } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import EarlierExperiments from './EarlierExperiments.vue';
import AppNote from '../ui/AppNote.vue';
import { modelSchema } from '@goblet/api/models';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionListSchema, harnessBuildListSchema } from '@goblet/api/config';
import { experimentSchema } from '@goblet/api/experiment';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { isObstacle, reviewPlan } from '@goblet/api/plan-review';
import type { PresetOffer } from '@goblet/api/presets';
import type { Plan } from '@goblet/api/plan';
import type { Permission } from '@goblet/api/permissions';
import { taskVersionListSchema } from '@goblet/api/task';
import { computed, provide, watch } from 'vue';
import { useRouter } from 'vue-router';
import ExperimentFailure from './ExperimentFailure.vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { draftEstimate } from '@goblet/api/estimate';
import { counted, harnessName, midSentence } from '../ui/words';
import ErrorNote from '../ui/ErrorNote.vue';
import ExperimentHead from './ExperimentHead.vue';
import { mayReset } from './may-reset';
import { showMonth } from './show-moment';
import { useUnsavedDrafts } from './unsaved-drafts';

/**
 * What the tabs of a plan share: the head, the tabs and the form that saves a draft whole. The page
 * waits for everything a plan can be made of, and hands it to the tab. A locked plan is only read.
 */
const props = defineProps<{ projectId: string; experimentId: string; note: string }>();
const session = useSession();
const drafts = useUnsavedDrafts();
const router = useRouter();

const inProject = (path: string) => `/projects/${props.projectId}/${path}`;
const address = () => inProject(`experiments/${props.experimentId}`);
const { data: experiment, failure, retry, readAgain } = useAnswer(address, experimentSchema);
const configVersions = useAnswer(() => address() + '/config-versions', configVersionListSchema);
const allBuilds = useAnswer(
  () => (holds(session.value, 'adapter.view') ? '/harness-builds' : undefined),
  harnessBuildListSchema,
);
const allModels = useAnswer(
  () => (holds(session.value, 'model.view') ? '/model-entries' : undefined),
  modelSchema.array(),
);
// Running a saved pair need not grant access to either platform catalogue.
const harnessBuilds = computed(() =>
  holds(session.value, 'adapter.view')
    ? allBuilds.data.value
    : configVersions.data.value?.map((v) => ({ id: v.harnessBuildId, ...v.harness })),
);
const modelEntries = computed(() =>
  holds(session.value, 'model.view')
    ? allModels.data.value
    : configVersions.data.value?.map((v) => ({ id: v.modelEntryId, name: v.model })),
);
const draft = computed(() => drafts.draftOf(props.experimentId));
const selectedSet = computed(() => draft.value?.plan.taskSetVersionId);
const taskVersions = useAnswer(
  () =>
    selectedSet.value
      ? inProject('task-versions?taskSetVersionId=' + selectedSet.value)
      : undefined,
  taskVersionListSchema,
);
const limits = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const tasks = computed(() => (selectedSet.value ? taskVersions.data.value : []));

watch(
  experiment,
  (saved) => {
    if (saved) drafts.open(saved);
  },
  { immediate: true },
);
const projectBudget = useAnswer(() => inProject('budget'), projectBudgetSchema);
const budget = projectBudget.data;
const aboveBudget = computed(() => {
  const cap = draft.value?.plan.execution.spendingCap;
  const left = budget.value?.leftUsd;
  return left != null && cap?.unit === 'usd' && cap.amount > left;
});
/** Two configs can miss the same thing, which is said once. */
const unmatched = computed(() => [
  ...new Set(
    (drafts.unmatched.get(props.experimentId) ?? []).map(({ part, name, reason }) => {
      const [first = '', ...rest] = name.split(' ');
      const shown = part === 'Harness build' ? [harnessName(first), ...rest].join(' ') : name;
      return `${part}, ${shown}: ${reason}`;
    }),
  ),
]);
const changed = computed(() => drafts.isChanged(props.experimentId));
const isDraft = computed(() => experiment.value?.state === 'draft');
const holdsAll = (...permissions: Permission[]) =>
  permissions.every((permission) =>
    holds(session.value, permission, props.projectId, experiment.value?.owner.id),
  );
const mayUsePlan = computed(
  () =>
    !experiment.value?.archivedAt &&
    holdsAll('experiment.run', 'experiment.view', 'config.view') &&
    (session.value?.roles.includes('admin') ||
      session.value?.account.id === experiment.value?.owner.id),
);
const mayChange = computed(() => isDraft.value && mayUsePlan.value);
const mayShare = computed(() => mayUsePlan.value && holdsAll('config.edit'));
provide(mayReset, mayChange);
const parts = computed(() =>
  experiment.value &&
  configVersions.data.value &&
  harnessBuilds.value &&
  modelEntries.value &&
  tasks.value &&
  limits.data.value
    ? {
        configVersions: configVersions.data.value,
        harnessBuilds: harnessBuilds.value,
        modelEntries: modelEntries.value,
        taskSetChoices: experiment.value.taskSetChoices,
        tasks: tasks.value,
        defaultJudgeId: experiment.value.defaultJudgeId,
        limits: limits.data.value,
        executionDefaults: experiment.value.executionDefaults,
        projectDefaults: experiment.value.projectDefaults ?? null,
      }
    : undefined,
);
const changedVersions = computed(() => configVersions.data.value ?? []);
const estimate = computed(() => {
  const saved = experiment.value;
  if (!saved || !draft.value || !parts.value) return null;
  if (saved.lock) return saved.estimate;
  return draftEstimate(
    draft.value.plan,
    changedVersions.value,
    saved.trialAverages ?? {},
    parts.value,
  );
});
/** Whether what the API said of the tasks and the judge of the saved plan holds for the draft too. */
const savedChecksHold = computed(() => {
  const about = (plan: Plan) => {
    const { baselineId, compared, tasks, analysis } = plan;
    const configs = [baselineId, ...compared.map(({ configVersionId }) => configVersionId)];
    const { judgeModelEntryId, rubricPassMark } = analysis;
    return JSON.stringify([
      configs,
      plan.taskSetVersionId,
      tasks,
      judgeModelEntryId,
      rubricPassMark,
    ]);
  };
  return (
    !!experiment.value && !!draft.value && about(draft.value.plan) === about(experiment.value.plan)
  );
});
/** Why the plan cannot be locked yet, beside the button that waits for it. */
const waiting = computed(() => {
  if (!mayChange.value || !review.value || changed.value) return '';
  const open = review.value.readiness.filter(isObstacle).length;
  return open ? `Not ready: ${counted(open, 'open readiness check')} on Plan.` : '';
});
const review = computed(() => {
  if (!draft.value || !parts.value) return undefined;
  const worked = reviewPlan(draft.value.plan, {
    ...parts.value,
    configProblems: experiment.value?.review.configProblems ?? {},
    // A new limit never touches a locked plan.
    limits: isDraft.value ? parts.value.limits : null,
  });
  const saved = savedChecksHold.value ? [...(experiment.value?.savedChecks ?? [])] : [];
  if (isDraft.value && worked.trialCount > 20_000)
    saved.push({
      state: 'blocked',
      text: 'Choose at most 20,000 trials by reducing runs, tasks or repetitions.',
    });
  return {
    ...worked,
    readiness: [...worked.readiness, ...saved],
    ready: worked.ready && !saved.some(isObstacle),
  };
});

const { busy, failure: refusal, run } = useAction();

async function refreshMatrix(offer?: PresetOffer) {
  const before = draft.value;
  await configVersions.readAgain();
  await readAgain();
  const saved = experiment.value;
  if (!saved || failure.value || !before) return;
  drafts.take(saved);
  const fresh = draft.value;
  if (offer) {
    // Only the matrix was saved. Preserve the other fields while applying the preset's main tasks.
    const { baselineId, compared, comparisons, matrix } = fresh.plan;
    fresh.name = before.name;
    fresh.plan = {
      ...before.plan,
      baselineId,
      compared,
      comparisons,
      matrix,
      tasks: offer.tasks,
      presets: offer.presets,
    };
  }
}
async function save(): Promise<void> {
  await attempt(async () => {
    const body = drafts.toSave(props.experimentId);
    const saved = await callApi('PUT', address(), { body, answer: experimentSchema });
    // The saved plan can name versions that were just made, so they are read first.
    await configVersions.readAgain();
    drafts.take(saved);
    await readAgain();
  });
}

/** Locking a large plan writes every trial of it before the API answers. */
const START_LIMIT_MS = 60_000;

async function start(): Promise<void> {
  await attempt(async () => {
    await callApi('POST', `${address()}/start`, {
      answer: experimentSchema,
      limitMs: START_LIMIT_MS,
    });
    await readAgain();
    const { projectId, experimentId } = props;
    await router.push({ name: 'experiment-run', params: { projectId, experimentId } });
  });
}

/** Does one thing at a time, and shows why when it is refused. */
function attempt(action: () => Promise<void>): Promise<void> {
  return run(async () => {
    try {
      await action();
    } catch (error) {
      // An admin may have changed a limit since the page was opened. The reason does not wait for it.
      void Promise.all([limits.readAgain(), projectBudget.readAgain()]);
      throw error;
    }
  });
}

/** What the plan is built from and could not be read. */
const unread = computed(() =>
  [
    { what: 'Configs', from: configVersions },
    { what: 'Harness builds', from: allBuilds },
    { what: 'Models', from: allModels },
    { what: 'Tasks', from: taskVersions },
    { what: 'Limits', from: limits },
    { what: 'Project budget', from: projectBudget },
  ].flatMap(({ what, from: { failure, retry } }) =>
    failure.value === undefined ? [] : [{ what, reason: failure.value, retry: retry.value }],
  ),
);
/** One note for all of them: when the API is away, none can be read. */
const unreadNames = computed(() =>
  new Intl.ListFormat('en-GB').format(
    unread.value.map(({ what }, index) => (index ? midSentence(what) : what)),
  ),
);
</script>

<template>
  <ExperimentFailure
    v-if="failure && !experiment"
    :project-id
    :experiment-id
    :read="false"
    :retry="[retry]"
    >{{ failure }}</ExperimentFailure
  >
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment && draft">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
      <template v-if="isDraft && !experiment.archivedAt">
        <span v-if="mayChange" class="muted">{{ note }}</span>
        <span v-else class="muted">
          Only its owner, {{ experiment.owner.name }}, or an admin can change it.
        </span>
        <span v-if="waiting" class="muted">{{ waiting }}</span>
      </template>
      <template v-if="mayChange" #actions>
        <div class="page-actions">
          <span class="muted" role="status">{{ changed ? 'Unsaved changes' : 'Saved' }}</span>
          <button
            class="button"
            type="submit"
            form="draft"
            :disabled="busy || aboveBudget || !parts"
          >
            Save draft
          </button>
          <button
            class="button primary"
            type="button"
            :disabled="busy || changed || aboveBudget || !review?.ready"
            @click="start"
          >
            Lock plan and run
          </button>
        </div>
      </template>
    </ExperimentHead>
    <ErrorNote v-if="refusal">{{ refusal }}</ErrorNote>
    <ErrorNote v-if="failure" what="Experiment" :retry>{{ failure }}</ErrorNote>
    <EarlierExperiments
      v-if="isDraft && experiment.follows"
      :project-id
      :earlier="experiment.earlierExperiments"
    />
    <AppNote v-if="isDraft && unmatched.length" tone="warn">
      <p><b>Not everything in the saved setup could be used as it was.</b></p>
      <ul>
        <li v-for="item in unmatched" :key="item">{{ item }}</li>
      </ul>
    </AppNote>
    <AppNote v-if="isDraft && aboveBudget && budget?.leftUsd != null" tone="bad">
      The spending cap exceeds the remaining project budget. {{ sayUsd(budget.leftUsd) }} is left in
      {{ showMonth(budget.month) }}.
    </AppNote>
    <ErrorNote v-if="unread.length" :what="unreadNames" :retry="unread.map(({ retry }) => retry)">{{
      unread[0]?.reason
    }}</ErrorNote>
    <form v-if="parts && review" id="draft" @submit.prevent="save">
      <!-- Another person's draft and a locked plan can be read, not changed, and nothing changes while it is saved. -->
      <fieldset class="column" :disabled="!mayChange || busy">
        <slot
          :draft
          :parts
          :changed-versions
          :review
          :estimate
          :may-change
          :refresh-matrix
          :attempt
          :changed
          :saved-checks-hold
          :budget="isDraft ? budget : undefined"
        />
      </fieldset>
    </form>
    <LoadingState v-else-if="!unread.length">Loading the plan…</LoadingState>
    <slot
      v-if="review && parts"
      name="after"
      :draft
      :review
      :may-change
      :may-share
      :busy
      :parts
      :changed
      :refresh-matrix
    />
  </template>
</template>

<style scoped>
ul {
  margin: 0;
  padding-left: 18px;
}
</style>
