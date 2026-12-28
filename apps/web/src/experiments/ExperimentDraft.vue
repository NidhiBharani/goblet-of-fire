<script setup lang="ts">
import { defaultsSchema, projectBudgetSchema } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import EarlierExperiments from './EarlierExperiments.vue';
import AppNote from '../ui/AppNote.vue';
import { modelSchema } from '@goblet/api/models';
import LoadingState from '../ui/LoadingState.vue';
import { agentListSchema } from '@goblet/api/agent';
import { configVersionListSchema, harnessBuildListSchema } from '@goblet/api/config';
import { experimentSchema } from '@goblet/api/experiment';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { isObstacle, reviewPlan } from '@goblet/api/plan-review';
import type { Plan } from '@goblet/api/plan';
import type { Permission } from '@goblet/api/permissions';
import { tasksToPlan } from '@goblet/api/plan-settings';
import { taskVersionListSchema } from '@goblet/api/task';
import { computed, provide, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import ExperimentFailure from './ExperimentFailure.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { draftEstimate } from '@goblet/api/estimate';
import { useCoverage } from '../configs/coverage';
import { counted, harnessName, midSentence } from '../ui/words';
import { changesAnything, withChanges } from './config-changes';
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
const {
  data: configVersions,
  failure: noConfigs,
  retry: retryConfigs,
  readAgain: readVersionsAgain,
} = useAnswer(() => inProject('config-versions'), configVersionListSchema);
const {
  data: harnessBuilds,
  failure: noBuilds,
  retry: retryBuilds,
} = useAnswer(() => '/harness-builds', harnessBuildListSchema);
const {
  data: modelEntries,
  failure: noModels,
  retry: retryModels,
} = useAnswer(() => '/model-entries', modelSchema.array());
const {
  data: agents,
  failure: noAgents,
  retry: retryAgents,
} = useAnswer(() => inProject('agents'), agentListSchema);
const {
  data: taskVersions,
  failure: noTasks,
  retry: retryTasks,
} = useAnswer(
  () =>
    inProject(
      'task-versions' +
        (experiment.value?.plan.taskSetVersionId
          ? '?taskSetVersionId=' + experiment.value.plan.taskSetVersionId
          : ''),
    ),
  taskVersionListSchema,
);
const {
  data: limits,
  failure: noLimits,
  retry: retryLimits,
  readAgain: readLimitsAgain,
} = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const { data: coverage } = useCoverage(props.projectId);
/** By the saved plan, so that a task taken out and put back keeps its version. */
const tasks = computed(() =>
  experiment.value && taskVersions.value
    ? tasksToPlan(experiment.value.plan, taskVersions.value)
    : undefined,
);

watch(
  experiment,
  (saved) => {
    if (saved) drafts.open(saved);
  },
  { immediate: true },
);
const draft = computed(() => drafts.draftOf(props.experimentId));
const {
  data: budget,
  failure: noBudget,
  retry: retryBudget,
  readAgain: refreshBudget,
} = useAnswer(() => inProject('budget'), projectBudgetSchema);
const { data: defaults } = useAnswer(() => inProject('defaults'), defaultsSchema);
const projectBaseline = computed(() => {
  const d = defaults.value;
  if (!d?.harnessBuildId || !d.modelEntryId || d.problems.length) return;
  return configVersions.value?.find((v) => {
    if (v.harnessBuildId !== d.harnessBuildId || v.modelEntryId !== d.modelEntryId) return false;
    // Each agent's own profiles are resolved to their versions when the config is created.
    const profiles =
      v.settings.profiles.mode === 'each_agents_own'
        ? { mode: 'each_agents_own', versions: [] }
        : v.settings.profiles;
    const expected =
      d.settings.profiles.mode === 'each_agents_own'
        ? { mode: 'each_agents_own', versions: [] }
        : d.settings.profiles;
    return (
      JSON.stringify({ ...v.settings, profiles }) ===
      JSON.stringify({ ...d.settings, profiles: expected })
    );
  });
});
const changedBaseline = computed(() => {
  const d = draft.value;
  return (
    d &&
    projectBaseline.value &&
    (d.plan.baselineId !== projectBaseline.value.versionId ||
      d.configChanges.some((c) => c.configVersionId === d.plan.baselineId))
  );
});
function resetBaseline() {
  const id = projectBaseline.value?.versionId;
  const d = draft.value;
  if (!id || !d) return;
  d.plan.baselineId = id;
  d.plan.compared = d.plan.compared.filter((c) => c.configVersionId !== id);
  d.configChanges = d.configChanges.filter((c) => c.configVersionId !== id);
}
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
const mayChange = computed(
  () =>
    isDraft.value &&
    !experiment.value?.archivedAt &&
    holdsAll('experiment.run', 'config.edit', 'report.edit'),
);
provide(mayReset, mayChange);
const mayStart = computed(
  () =>
    isDraft.value &&
    !experiment.value?.archivedAt &&
    holdsAll('experiment.run', 'experiment.control'),
);

const parts = computed(() =>
  experiment.value &&
  configVersions.value &&
  harnessBuilds.value &&
  modelEntries.value &&
  agents.value &&
  tasks.value &&
  limits.value
    ? {
        configVersions: configVersions.value,
        harnessBuilds: harnessBuilds.value,
        modelEntries: modelEntries.value,
        ownProfiles: coverage.value?.ownProfiles,
        agents: agents.value,
        tasks: tasks.value,
        defaultJudgeId: experiment.value.defaultJudgeId,
        limits: limits.value,
        executionDefaults: experiment.value.executionDefaults,
        projectDefaults: experiment.value.projectDefaults ?? null,
      }
    : undefined,
);
/** The config versions as the unsaved changes make them. */
const changedVersions = computed(() =>
  draft.value && parts.value ? withChanges(parts.value, draft.value.configChanges) : [],
);
const estimate = computed(() => {
  const saved = experiment.value;
  if (!saved || !draft.value || !parts.value) return null;
  if (saved.lock) return saved.estimate;
  const changedIds = new Set<string>();
  for (const change of draft.value.configChanges) {
    if (changesAnything(parts.value, change)) changedIds.add(change.configVersionId);
  }
  const earlier = Object.fromEntries(
    Object.entries(saved.trialAverages ?? {}).filter(([id]) => !changedIds.has(id)),
  );
  return draftEstimate(draft.value.plan, changedVersions.value, earlier, parts.value);
});
/** Whether what the API said of the tasks and the judge of the saved plan holds for the draft too. */
const savedChecksHold = computed(() => {
  const about = (plan: Plan) => {
    const { baselineId, compared, tasks, analysis } = plan;
    const configs = [baselineId, ...compared.map(({ configVersionId }) => configVersionId)];
    const { judgeModelEntryId, rubricPassMark } = analysis;
    return JSON.stringify([configs, tasks, judgeModelEntryId, rubricPassMark]);
  };
  return (
    !!experiment.value &&
    !!draft.value &&
    draft.value.configChanges.length === 0 &&
    about(draft.value.plan) === about(experiment.value.plan)
  );
});
/** Why the plan cannot be locked yet, beside the button that waits for it. */
const waiting = computed(() => {
  if (!mayStart.value || !review.value || changed.value) return '';
  const open = review.value.readiness.filter(isObstacle).length;
  return open ? `Not ready: ${counted(open, 'open readiness check')} on Plan.` : '';
});
const review = computed(() => {
  if (!draft.value || !parts.value) return undefined;
  const worked = reviewPlan(draft.value.plan, {
    ...parts.value,
    configVersions: changedVersions.value,
    configProblems: Object.fromEntries(
      Object.entries(experiment.value?.review.configProblems ?? {}).filter(
        ([id]) => !draft.value?.configChanges.some((c) => c.configVersionId === id),
      ),
    ),
    // A new limit never touches a locked plan.
    limits: isDraft.value ? parts.value.limits : null,
  });
  const saved = savedChecksHold.value ? (experiment.value?.savedChecks ?? []) : [];
  return {
    ...worked,
    readiness: [...worked.readiness, ...saved],
    ready: worked.ready && !saved.some(isObstacle),
  };
});

// Changing tasks on either tab can remove an agent's eligibility before the lock.
watch(
  () => review.value?.eligibleAgentIds,
  (eligible) => {
    if (!eligible || !mayChange.value || !draft.value) return;
    for (const config of draft.value.plan.compared) {
      const ids = config.verdictAgentIds;
      if (ids?.some((id) => !eligible.includes(id)))
        config.verdictAgentIds = ids.filter((id) => eligible.includes(id));
    }
  },
);
const busy = ref(false);
const refusal = ref<string>();

async function refreshGrid() {
  await readVersionsAgain();
  await readAgain();
}
async function save(): Promise<void> {
  await attempt(async () => {
    const body = drafts.toSave(props.experimentId);
    const saved = await callApi('PUT', address(), { body, answer: experimentSchema });
    // The saved plan can name versions that were just made, so they are read first.
    await readVersionsAgain();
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
async function attempt(action: () => Promise<void>): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    await action();
  } catch (error) {
    refusal.value = reasonOf(error);
    // An admin may have changed a limit since the page was opened.
    await Promise.all([readLimitsAgain(), refreshBudget()]);
  } finally {
    busy.value = false;
  }
}

/** What the plan is built from and could not be read. */
const unread = computed(() =>
  [
    { what: 'Configs', reason: noConfigs.value, retry: retryConfigs.value },
    { what: 'Harness builds', reason: noBuilds.value, retry: retryBuilds.value },
    { what: 'Models', reason: noModels.value, retry: retryModels.value },
    { what: 'Agents', reason: noAgents.value, retry: retryAgents.value },
    { what: 'Tasks', reason: noTasks.value, retry: retryTasks.value },
    { what: 'Limits', reason: noLimits.value, retry: retryLimits.value },
    { what: 'Project budget', reason: noBudget.value, retry: retryBudget.value },
  ].filter(({ reason }) => reason !== undefined),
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
        <span v-if="mayChange && changedBaseline" class="muted">
          Baseline changed from the project default.
          <button type="button" class="link" :disabled="busy" @click="resetBaseline">
            Reset baseline
          </button>
        </span>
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
            v-if="mayStart"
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
      :busy
      :parts
      :changed
      :refresh-grid
    />
  </template>
</template>

<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

ul {
  margin: 0;
  padding-left: 18px;
}
</style>
