<script setup lang="ts">
import PageHead from '../ui/PageHead.vue';
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ItemActions from '../project-settings/ItemActions.vue';
import StateBadge from '../ui/StateBadge.vue';
import ExperimentStateBadge from './ExperimentStateBadge.vue';
import ExperimentTabs from './ExperimentTabs.vue';
import { showMoment } from './show-moment';

/** The top of every page of an experiment: its name, its state, when its plan was locked, what it was copied from and the tabs. */
const props = defineProps<{ projectId: string; experiment: ExperimentAnswer }>();

const lockedAt = computed(() => {
  const at = props.experiment.lock?.at;
  return at === undefined ? undefined : showMoment(at);
});
const origins = computed(() => {
  const { follows, copiedFrom, repeatedFrom } = props.experiment;
  return [
    ...(follows ? [{ ...follows, words: 'Follow-up to', page: 'experiment-results' }] : []),
    ...(copiedFrom ? [{ ...copiedFrom, words: 'Copied from', page: 'experiment-plan' }] : []),
    ...(repeatedFrom
      ? [{ ...repeatedFrom, words: 'Repeated from', page: 'experiment-validity' }]
      : []),
  ];
});
</script>

<template>
  <PageHead :title="experiment.name">
    <template #breadcrumb>
      <RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
      {{ experiment.name }}
    </template>

    <template #state
      ><ExperimentStateBadge :state="experiment.state" /><StateBadge
        v-if="experiment.archivedAt"
        tone="neutral"
        sign="over"
        >Archived</StateBadge
      ></template
    >
    <span v-if="lockedAt" class="muted">Plan locked {{ lockedAt }}</span>
    <span v-for="{ words, id, name, page } in origins" :key="page" class="muted"
      >{{ words }}
      <RouterLink class="link" :to="{ name: page, params: { projectId, experimentId: id } }">{{
        name
      }}</RouterLink>
    </span>
    <slot />

    <template #actions
      ><div class="page-actions">
        <ItemActions
          :id="experiment.id"
          :project-id="projectId"
          kind="experiment"
          :name="experiment.name"
          :owner-id="experiment.owner.id"
          :archived-at="experiment.archivedAt"
          :running="['running', 'paused'].includes(experiment.state)"
        /><slot v-if="!experiment.archivedAt" name="actions" /></div
    ></template>
  </PageHead>
  <ExperimentTabs
    :project-id="projectId"
    :experiment-id="experiment.id"
    :started="experiment.lock !== null"
  />
</template>
