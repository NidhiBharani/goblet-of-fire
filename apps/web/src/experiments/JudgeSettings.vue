<script setup lang="ts">
import AppNote from '../ui/AppNote.vue';
import type { Plan } from '@goblet/api/plan';
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { computed } from 'vue';
import FormRow from '../ui/FormRow.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { useJudges } from '../tasks/judges';
const props = defineProps<{ configs: ConfigVersionAnswer[] }>();
const plan = defineModel<Plan>({ required: true });
const { data: judges, failure } = useJudges();
const eligible = computed(() => judges.value?.filter((j) => j.eligible) ?? []);
const assigned = computed(() => eligible.value.find((j) => j.assigned));
const selected = computed(() =>
  plan.value.analysis.judgeModelEntryId
    ? judges.value?.find((j) => j.modelEntryId === plan.value.analysis.judgeModelEntryId)
    : assigned.value,
);
const overlaps = computed(() => {
  const judge = selected.value;
  if (!judge) return false;
  const ids = [plan.value.baselineId, ...plan.value.compared.map((c) => c.configVersionId)];
  return props.configs.some((c) => {
    if (!ids.includes(c.versionId)) return false;
    const entry = judges.value?.find((j) => j.modelEntryId === c.modelEntryId);
    return (
      c.modelEntryId === judge.modelEntryId ||
      !!(judge.family && entry?.family === judge.family) ||
      !!(judge.realModel && entry?.realModel === judge.realModel)
    );
  });
});
const passMark = computed({
  get: () => plan.value.analysis.rubricPassMark ?? '',
  set: (n: number | string) => {
    plan.value.analysis.rubricPassMark = n === '' ? null : Number(n);
  },
});
</script>
<template>
  <FormRow v-slot="{ labelledBy }" label="Rubric pass mark (%)"
    ><input
      v-model.number="passMark"
      class="input"
      type="number"
      step="any"
      min="0.01"
      max="100"
      placeholder="Each task’s own"
      :aria-labelledby="labelledBy"
  /></FormRow>
  <FormRow v-slot="{ labelledBy }" label="Judge"
    ><select v-model="plan.analysis.judgeModelEntryId" class="input" :aria-labelledby="labelledBy">
      <option :value="null">
        {{ assigned ? 'Platform · ' + assigned.name : 'No calibrated default' }}
      </option>
      <option v-for="judge in eligible" :key="judge.modelEntryId" :value="judge.modelEntryId">
        {{ judge.name }}
      </option>
    </select></FormRow
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <p v-if="plan.analysis.judgeModelEntryId && !selected?.eligible">
    Selected judge unavailable or no longer calibrated.
  </p>
  <AppNote v-if="overlaps" tone="warn">
    The judge is a model under comparison or shares its family. It may favour its own family.
  </AppNote>
</template>
