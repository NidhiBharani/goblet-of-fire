<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import { watch } from 'vue';
import { RouterLink } from 'vue-router';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ResultBadge from './ResultBadge.vue';
import { useTaskTrials } from './task-trials';
import { trialResults, trialStates } from './trial-results';

/** How every trial of this trial's task went, each a way to its own page. */
const props = defineProps<{ projectId: string; trial: TrialAnswer; experimentId: string }>();
const { configs, failure, retry, readAgain } = useTaskTrials(props);
// A diagnosis on this page changes how its trial counts.
watch(() => props.trial.result, readAgain);

type TaskTrial = (typeof configs.value)[number]['trials'][number];
const labelOf = ({ result, state }: TaskTrial) =>
  (result ? trialResults[result] : trialStates[state]).label;
</script>

<template>
  <AppCard v-if="failure || configs.length" title="Task trials">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <ul v-else class="rows">
      <li v-for="config in configs" :key="config.id" class="stack">
        <div class="split">
          <ConfigName :name="config.name" :place="config.place" />
          <span class="muted"
            >{{ config.scored ? `${config.passed} of ${config.scored} passed` : 'None scored'
            }}{{ config.notScored ? `, ${config.notScored} not scored` : '' }}</span
          >
        </div>
        <div class="trials">
          <RouterLink
            v-for="one in config.trials"
            :key="one.id"
            :to="{ name: 'trial', params: { projectId, trialId: one.id }, query: $route.query }"
            :aria-current="one.id === trial.id ? 'page' : undefined"
            :title="labelOf(one)"
          >
            <ResultBadge :result="one.result" :state="one.state"
              ><span aria-hidden="true">{{ one.index }}</span
              ><span class="hidden-text"
                >Trial {{ one.index }}, {{ labelOf(one) }}</span
              ></ResultBadge
            >
          </RouterLink>
        </div>
      </li>
    </ul>
  </AppCard>
</template>

<style scoped>
.rows > li.stack {
  gap: 6px;
}

.rows > li:first-child {
  padding-top: 0;
}

.rows > li:last-child {
  padding-bottom: 0;
}

.trials {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* The trial of this page. */
.trials [aria-current] :deep(.badge) {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

@media (max-width: 860px) {
  .trials a {
    display: inline-flex;
    align-items: center;
    min-width: 44px;
    min-height: 44px;
  }
}
</style>
