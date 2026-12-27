<script setup lang="ts">
import { agentListSchema } from '@goblet/api/agent';
import {
  configVersionListSchema,
  harnessBuildListSchema,
  modelEntryListSchema,
} from '@goblet/api/config';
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
import { withChanges } from './config-changes';
import ExperimentTabs from './ExperimentTabs.vue';
import { useUnsavedDrafts } from './unsaved-drafts';

/**
 * What every tab of a draft shares: its head, its tabs and the form that saves it whole. The page
 * waits for everything a plan can be made of, and hands it to the tab.
 */
const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession();
const drafts = useUnsavedDrafts();

const inProject = (path: string) => `/projects/${props.projectId}/${path}`;
const address = () => inProject(`experiments/${props.experimentId}`);
const { data: experiment, failure, readAgain } = useAnswer(address, experimentSchema);
const {
  data: configVersions,
  failure: noConfigs,
  readAgain: readVersionsAgain,
} = useAnswer(() => inProject('config-versions'), configVersionListSchema);
const { data: harnessBuilds, failure: noBuilds } = useAnswer(
  () => '/harness-builds',
  harnessBuildListSchema,
);
const { data: modelEntries, failure: noModels } = useAnswer(
  () => '/model-entries',
  modelEntryListSchema,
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
  (['experiment.run', 'config.edit', 'report.edit'] as const).every((permission) =>
    holds(session.value, permission, props.projectId, experiment.value?.owner.id),
  ),
);

const parts = computed(() =>
  configVersions.value && harnessBuilds.value && modelEntries.value && agents.value && tasks.value
    ? {
        configVersions: configVersions.value,
        harnessBuilds: harnessBuilds.value,
        modelEntries: modelEntries.value,
        agents: agents.value,
        tasks: tasks.value,
      }
    : undefined,
);
/** The config versions as the unsaved changes make them. */
const changedVersions = computed(() =>
  draft.value && parts.value ? withChanges(parts.value, draft.value.configChanges) : [],
);
const review = computed(() =>
  draft.value && parts.value
    ? reviewPlan(draft.value.plan, { ...parts.value, configVersions: changedVersions.value })
    : undefined,
);

const busy = ref(false);
const refusal = ref<string>();

async function save(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const body = drafts.toSave(props.experimentId);
    const saved = await callApi('PUT', address(), { body, answer: experimentSchema });
    // The saved plan can name versions that were just made, so they are read first.
    await readVersionsAgain();
    drafts.take(saved);
    await readAgain();
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}

const problem = computed(() =>
  [refusal, failure, noConfigs, noBuilds, noModels, noAgents, noTasks]
    .map(({ value }) => value)
    .find((reason) => reason !== undefined),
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
        <button class="button" type="submit" form="draft" :disabled="busy">Save draft</button>
      </div>
    </header>
    <ExperimentTabs :project-id="projectId" :experiment-id="experimentId" />
    <form v-if="parts && review" id="draft" @submit.prevent="save">
      <!-- Another person's draft can be read, not changed, and nothing changes while it is saved. -->
      <fieldset class="column" :disabled="!mayChange || busy">
        <slot :draft :parts :changed-versions :review />
      </fieldset>
    </form>
    <slot v-if="review" name="after" :draft :review :may-change :busy />
  </template>
</template>

<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}
</style>
