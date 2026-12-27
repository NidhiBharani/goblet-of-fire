<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { computed } from 'vue';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import ExperimentHead from './ExperimentHead.vue';
import RunEventLog from './RunEventLog.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const { data: experiment, failure } = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}`,
  experimentSchema,
);

const counts = computed(() => {
  const trials = experiment.value?.lock?.trials;
  if (!trials) return [];
  return [
    { name: 'Finished', kind: 'finished', count: trials.finished },
    { name: 'Running', kind: 'running', count: trials.running },
    { name: 'Waiting', kind: 'waiting', count: trials.waiting },
    { name: 'Not scored', kind: 'not-scored', count: trials.notScored },
  ];
});
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment" />
    <p v-if="!experiment.lock" class="card">The run has not started.</p>
    <template v-else>
      <section class="card trials" aria-labelledby="trials">
        <h2 id="trials">Trials</h2>
        <dl>
          <div v-for="{ name, kind, count } in counts" :key="kind">
            <dt><i :class="kind" aria-hidden="true"></i>{{ name }}</dt>
            <dd>{{ count.toLocaleString('en') }}</dd>
          </div>
        </dl>
        <div class="bar" aria-hidden="true">
          <template v-for="{ kind, count } in counts" :key="kind">
            <i v-if="count > 0" :class="kind" :style="{ flexGrow: count }"></i>
          </template>
        </div>
      </section>
      <p v-if="experiment.state === 'running'" class="card muted">
        Pass rates are hidden until all trials finish.
      </p>
      <RunEventLog :project-id="projectId" :experiment-id="experiment.id" />
    </template>
  </template>
</template>

<style scoped>
.trials {
  padding: 0;
}

h2 {
  padding: 12px 14px 0;
}

dl {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
  border-bottom: 1px solid var(--border);
}

dl > div {
  padding: 11px 14px 12px;
}

dl > div + div {
  border-left: 1px solid var(--border);
}

dt {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
}

dt i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

dd {
  margin: 2px 0 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.25;
}

.bar {
  display: flex;
  gap: 2px;
  height: 8px;
  margin: 12px 14px;
}

.bar i {
  min-width: 4px;
  border-radius: 2px;
}

.finished {
  background: var(--accent);
}

.running {
  background: var(--warn-solid);
}

.waiting {
  background: var(--border-strong);
}

.not-scored {
  background: var(--bad-solid);
}

@media (max-width: 860px) {
  dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  dl > div:nth-child(3) {
    border-left: 0;
  }
}
</style>
