<script setup lang="ts">
import { agentListSchema } from '@goblet/api/agent';
import { configVersionListSchema } from '@goblet/api/config';
import { experimentSchema, experimentStateNames } from '@goblet/api/experiment';
import { reviewPlan } from '@goblet/api/plan-review';
import { taskListSchema } from '@goblet/api/task';
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';
import ExperimentTabs from './ExperimentTabs.vue';
import PlanConfigs from './PlanConfigs.vue';
import PlanTasks from './PlanTasks.vue';
import ReadinessChecks from './ReadinessChecks.vue';
import SampleSizeCard from './SampleSizeCard.vue';
import { useUnsavedDrafts } from './unsaved-drafts';

const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession();
const drafts = useUnsavedDrafts();

const inProject = (path: string) => `/projects/${props.projectId}/${path}`;
const address = () => inProject(`experiments/${props.experimentId}`);
const { data: experiment, failure, readAgain } = useAnswer(address, experimentSchema);
const { data: configVersions, failure: noConfigs } = useAnswer(
  () => inProject('config-versions'),
  configVersionListSchema,
);
const { data: agents, failure: noAgents } = useAnswer(() => inProject('agents'), agentListSchema);
const { data: tasks, failure: noTasks } = useAnswer(() => inProject('tasks'), taskListSchema);

watch(
  experiment,
  (saved) => {
    if (saved) drafts.open(saved);
  },
  { immediate: true },
);
const draft = computed(() => drafts.draftOf(props.experimentId));
const changed = computed(() => drafts.isChanged(props.experimentId));
const mayChange = computed(() =>
  (['experiment.run', 'report.edit'] as const).every((permission) =>
    holds(session.value, permission, props.projectId, experiment.value?.owner.id),
  ),
);

/** Everything the plan can be made of. The page waits for all of it. */
const parts = computed(() =>
  configVersions.value && agents.value && tasks.value
    ? { configVersions: configVersions.value, agents: agents.value, tasks: tasks.value }
    : undefined,
);
const review = computed(() =>
  draft.value && parts.value ? reviewPlan(draft.value.plan, parts.value) : undefined,
);

const busy = ref(false);
const refusal = ref<string>();

async function save(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const saved = await callApi('PUT', address(), { body: draft.value, answer: experimentSchema });
    drafts.take(saved);
    await readAgain();
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}

const problem = computed(
  () => refusal.value ?? failure.value ?? noConfigs.value ?? noAgents.value ?? noTasks.value,
);
</script>

<template>
  <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
  <template v-if="experiment && draft">
    <header class="page-head">
      <div>
        <p class="crumb">
          <RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
          {{ experiment.name }}
        </p>
        <div class="page-title">
          <h1>{{ experiment.name }}</h1>
          <StateBadge tone="neutral">{{ experimentStateNames[experiment.state] }}</StateBadge>
          <span v-if="mayChange" class="muted">The plan locks when the run starts.</span>
          <span v-else class="muted">
            Only its owner, {{ experiment.owner.name }}, or an admin can change it.
          </span>
        </div>
      </div>
      <div v-if="mayChange" class="page-actions">
        <span class="muted" role="status">{{ changed ? 'Unsaved changes' : 'Saved' }}</span>
        <button class="button" type="submit" form="plan" :disabled="busy">Save draft</button>
      </div>
    </header>
    <ExperimentTabs :project-id="projectId" :experiment-id="experimentId" />
    <form v-if="parts && review" id="plan" @submit.prevent="save">
      <!-- Another person's draft can be read, not changed, and nothing changes while it is saved. -->
      <fieldset class="column" :disabled="!mayChange || busy">
        <section class="card field" aria-labelledby="name-heading">
          <h2 id="name-heading">Name</h2>
          <input
            v-model="draft.name"
            aria-labelledby="name-heading"
            required
            maxlength="120"
            autocomplete="off"
          />
        </section>
        <PlanConfigs
          v-model:plan="draft.plan"
          :versions="parts.configVersions"
          :comparisons="review.comparisons"
        />
        <section class="card field" aria-labelledby="hypothesis-heading">
          <h2 id="hypothesis-heading">Hypothesis</h2>
          <label for="hypothesis">Expected outcome</label>
          <textarea id="hypothesis" v-model="draft.plan.hypothesis" rows="2" maxlength="5000" />
        </section>
        <PlanTasks
          v-model:plan="draft.plan"
          :agents="parts.agents"
          :tasks="parts.tasks"
          :review="review"
        />
      </fieldset>
    </form>
    <!-- Outside the plan's form, as an unfinished question to the planner stops no saving. -->
    <SampleSizeCard
      v-if="review"
      :key="experimentId"
      v-model:plan="draft.plan"
      :project-id="projectId"
      :main-task-count="review.mainTaskCount"
      :may-change="mayChange"
      :busy="busy"
    />
    <ReadinessChecks v-if="review" :items="review.readiness" />
  </template>
</template>

<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

.field h2 {
  margin-bottom: 8px;
}
</style>
