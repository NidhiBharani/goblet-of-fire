<script setup lang="ts">
import { trialSchema, type TrialState } from '@goblet/api/trial';
import { networkPolicyNames } from '@goblet/api/task';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import { useChanges } from '../api/use-changes';
import StateBadge from '../StateBadge.vue';
import { checkTypeNames } from '../tasks/check-types';
import NetworkPolicyCard from '../tasks/NetworkPolicyCard.vue';
import { checkOutcomes, trialResults } from './trial-results';

const props = defineProps<{ projectId: string; trialId: string }>();
const address = () => `/projects/${props.projectId}/trials/${props.trialId}`;
const { data: trial, failure, refused, readAgain } = useAnswer(address, trialSchema);
// Once it has its result, nothing about it changes.
useChanges(
  () => (trial.value?.result === null && !refused.value ? `${address()}/progress` : undefined),
  readAgain,
);

const states: Record<TrialState, { tone: 'neutral' | 'bad'; label: string }> = {
  planned: { tone: 'neutral', label: 'Planned' },
  queued: { tone: 'neutral', label: 'Queued' },
  running: { tone: 'neutral', label: 'Running' },
  completed: { tone: 'neutral', label: 'Completed' },
  timed_out: { tone: 'bad', label: 'Timed out' },
  fault: { tone: 'bad', label: 'Fault' },
  graded: { tone: 'neutral', label: 'Graded' },
};
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-if="trial">
    <header>
      <p class="crumb">
        <RouterLink :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> /
        <RouterLink
          :to="{ name: 'task', params: { projectId, versionId: trial.task.versionId } }"
          >{{ trial.task.name }}</RouterLink
        >
        / Trial {{ trial.index }}
      </p>
      <div class="page-title">
        <h1>Trial {{ trial.index }}</h1>
        <span role="status">
          <StateBadge :tone="states[trial.state].tone">{{ states[trial.state].label }}</StateBadge>
        </span>
      </div>
    </header>
    <section v-if="trial.result !== null" class="card stack" aria-labelledby="outcome">
      <h2 id="outcome">Outcome</h2>
      <dl class="values">
        <dt>Result</dt>
        <dd>
          <StateBadge :tone="trialResults[trial.result].tone">{{
            trialResults[trial.result].label
          }}</StateBadge>
        </dd>
        <template v-if="trial.attempts.at(-1)?.reason">
          <dt>Reason</dt>
          <dd>{{ trial.attempts.at(-1)?.reason }}</dd>
        </template>
      </dl>
    </section>
    <section
      v-if="trial.checkResults.length > 0"
      class="card stack"
      aria-labelledby="check-results"
    >
      <h2 id="check-results">Check results</h2>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Check</th>
              <th scope="col">Looked at</th>
              <th scope="col">Expected</th>
              <th scope="col">Found</th>
              <th scope="col">Outcome</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(check, index) in trial.checkResults" :key="index">
              <th scope="row">
                {{ check.name }}
                <span class="muted type">{{ checkTypeNames[check.type] }}</span>
              </th>
              <td class="text">{{ check.looked_at }}</td>
              <td>
                <div class="mono text">{{ check.expected }}</div>
              </td>
              <td>
                <span v-if="check.found === null" class="muted">Nothing</span>
                <div v-else class="mono text">{{ check.found }}</div>
              </td>
              <td>
                <StateBadge :tone="checkOutcomes[check.outcome].tone">{{
                  checkOutcomes[check.outcome].label
                }}</StateBadge>
                <span class="message">{{ check.message }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <section class="card stack" aria-labelledby="versions">
      <h2 id="versions">Versions</h2>
      <dl class="values">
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
    <NetworkPolicyCard
      v-if="trial.networkPolicy"
      :policy="trial.networkPolicy"
      :allowed-domains="trial.allowedDomains"
    >
      <p v-if="trial.networkPolicy !== 'no_internet'" class="muted">
        A result under {{ networkPolicyNames[trial.networkPolicy] }} is less repeatable: the sites
        it reaches can change.
      </p>
    </NetworkPolicyCard>
  </template>
</template>

<style scoped>
.type,
.message {
  display: block;
  margin-top: 4px;
  font-weight: 400;
}

/* A check can find a whole file. */
.text {
  min-width: 100px;
  max-height: 240px;
  overflow: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
