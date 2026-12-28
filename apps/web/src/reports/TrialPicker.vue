<script setup lang="ts">
import { experimentTrialsSchema } from '@goblet/api/experiment';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import type { PlanLabels } from '../experiments/plan-labels';
import { trialResults } from '../trials/trial-results';
import AppCard from '../ui/AppCard.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import { MOST_TRIALS } from './report';

/** The trials a reader is sent to first. */
const props = defineProps<{ labels: PlanLabels; address: string }>();
const selected = defineModel<string[]>({ required: true });
const next = ref('');
const { data, failure, retry } = useAnswer(
  () => props.address + '/trials?scoring=recorded&scoreVersion=1',
  experimentTrialsSchema,
);
const tasks = computed(() =>
  Array.from(
    Map.groupBy(data.value ?? [], (trial) => trial.taskVersionId),
    ([id, rows]) => {
      const name = rows[0]?.taskName ?? 'Task';
      return {
        id,
        name,
        trials: rows.flatMap((trial) =>
          trial.result
            ? [
                {
                  id: trial.id,
                  task: name,
                  words:
                    props.labels.name(trial.configVersionId) + ', trial ' + String(trial.index),
                  result: trialResults[trial.result],
                },
              ]
            : [],
        ),
      };
    },
  ),
);
const chosen = computed(() =>
  selected.value.map((id) => ({
    id,
    trial: tasks.value.flatMap((t) => t.trials).find((t) => t.id === id),
  })),
);
/** What can still be added, by task: a list of every trial in one row is too long to read. */
const offered = computed(() =>
  tasks.value
    .map((t) => ({ ...t, trials: t.trials.filter(({ id }) => !selected.value.includes(id)) }))
    .filter((t) => t.trials.length > 0),
);
function add() {
  if (next.value && selected.value.length < MOST_TRIALS && !selected.value.includes(next.value)) {
    selected.value = [...selected.value, next.value];
    next.value = '';
  }
}
</script>

<template>
  <EmptyState v-if="data && !offered.length && !chosen.length" title="No trials available" />
  <AppCard v-else title="Selected trials">
    <template #aside>Two or three, or all if there are fewer</template>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <template v-else>
      <ul v-if="chosen.length" class="rows">
        <li v-for="{ id, trial } in chosen" :key="id" class="split">
          <span
            ><RouterLink
              class="link"
              :to="{
                name: 'trial',
                params: { trialId: id },
                query: { scoring: 'recorded', scoreVersion: 1 },
              }"
              >{{ trial?.task ?? 'Trial' }}</RouterLink
            >
            <span class="muted words">{{ trial?.words }}</span></span
          >
          <span class="end">
            <StateBadge v-if="trial" :tone="trial.result.tone">{{ trial.result.label }}</StateBadge>
            <button
              class="link"
              type="button"
              :aria-label="`Remove ${trial?.task ?? 'trial'}, ${trial?.words ?? ''}`"
              @click="selected = selected.filter((s) => s !== id)"
            >
              Remove
            </button>
          </span>
        </li>
      </ul>
      <form
        v-if="selected.length < MOST_TRIALS && offered.length"
        class="add"
        @submit.prevent="add"
      >
        <FormField v-slot="{ field }" label="Trial to add">
          <select v-bind="field" v-model="next">
            <option value="">Choose a trial</option>
            <optgroup v-for="t in offered" :key="t.id" :label="t.name">
              <option v-for="trial in t.trials" :key="trial.id" :value="trial.id">
                {{ trial.words }} · {{ trial.result.label }}
              </option>
            </optgroup>
          </select>
        </FormField>
        <button class="button" type="submit" :disabled="!next">Add trial</button>
      </form>
    </template>
  </AppCard>
</template>

<style scoped>
.rows > :first-child {
  padding-top: 0;
}

.words {
  display: block;
}

.end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
}

.add {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}

.add > .field {
  flex: 1 1 220px;
}
</style>
