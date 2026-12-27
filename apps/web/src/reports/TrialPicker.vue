<script setup lang="ts">
import { computed, ref } from 'vue';
import { taskResultsSchema } from '@goblet/api/results';
import { useAnswer } from '../api/use-answer';
import { trialResults } from '../trials/trial-results';
import { type Report, configName } from './report';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
const props = defineProps<{ report: Report; address: string }>();
const selected = defineModel<string[]>({ required: true });
const next = ref('');
const { data, failure } = useAnswer(() => props.address + '/results/tasks', taskResultsSchema);
const choices = computed(
  () =>
    data.value?.flatMap((t) =>
      t.configs.flatMap((c) =>
        c.trials.map((trial) => ({
          id: trial.id,
          label:
            t.name +
            ' · ' +
            configName(props.report, c.configVersionId) +
            ' · Trial ' +
            String(trial.index) +
            ' · ' +
            trialResults[trial.result].label,
        })),
      ),
    ) ?? [],
);
function add() {
  if (next.value && selected.value.length < 3 && !selected.value.includes(next.value)) {
    selected.value = [...selected.value, next.value];
    next.value = '';
  }
}
</script>
<template>
  <AppCard title="Selected trials">
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote><LoadingState v-else-if="!data" />
    <EmptyState v-else-if="!choices.length" title="No trials available" />
    <template v-else>
      <p>Choose two or three trials, or all if fewer.</p>
      <div v-for="id in selected" :key="id" class="split">
        <RouterLink class="link" :to="{ name: 'trial', params: { trialId: id } }">{{
          choices.find((c) => c.id === id)?.label ?? id
        }}</RouterLink>
        <button class="link" @click="selected = selected.filter((s) => s !== id)">Remove</button>
      </div>
      <label v-if="selected.length < 3" class="field"
        >Trial to add<select class="input" v-model="next">
          <option value="">Choose trial</option>
          <option
            v-for="c in choices.filter((c) => !selected.includes(c.id))"
            :key="c.id"
            :value="c.id"
          >
            {{ c.label }}
          </option>
        </select></label
      >
      <button v-if="selected.length < 3" class="button" :disabled="!next" @click="add">
        Add trial
      </button>
    </template>
  </AppCard>
</template>
