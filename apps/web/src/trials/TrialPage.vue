<script setup lang="ts">
import { trialSchema, type TrialState } from '@goblet/api/trial';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';

const props = defineProps<{ projectId: string; trialId: string }>();
const { data: trial, failure } = useAnswer(
  () => `/projects/${props.projectId}/trials/${props.trialId}`,
  trialSchema,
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
  </template>
</template>
