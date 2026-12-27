<script setup lang="ts">
import { computed } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { taskResultsSchema } from '@goblet/api/results';
import { useAnswer } from '../api/use-answer';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { trialResults } from './trial-results';
const props = defineProps<{
  address: string;
  task: string;
  config: string;
  side: 'left' | 'right';
}>();
const router = useRouter(),
  route = useRoute();
const { data, failure } = useAnswer(() => props.address + '/results/tasks', taskResultsSchema);
const trials = computed(
  () =>
    data.value
      ?.find((t) => t.taskVersionId === props.task)
      ?.configs.find((c) => c.configVersionId === props.config)?.trials,
);
async function change(event: Event) {
  if (event.target instanceof HTMLSelectElement)
    await router.push({ query: { ...route.query, [props.side]: event.target.value } });
}
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <FormField
    v-else-if="trials"
    :label="side === 'left' ? 'Baseline trial' : 'Compared trial'"
    v-slot="{ field }"
  >
    <select v-bind="field" :value="route.query[side]" @change="change">
      <option v-for="t in trials" :key="t.id" :value="t.id">
        Trial {{ t.index }} · {{ trialResults[t.result].label }}
      </option>
    </select>
  </FormField>
</template>
