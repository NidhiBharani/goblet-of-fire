<script setup lang="ts">
import AppNote from '../ui/AppNote.vue';
import type { Plan } from '@goblet/api/plan';
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { computed } from 'vue';
import FormRow from '../ui/FormRow.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateLine from '../ui/StateLine.vue';
import { useMayReset } from './may-reset';
import { holds, useSession } from '../access/session';
import { useJudges } from '../tasks/judges';
const props = defineProps<{
  configs: ConfigVersionAnswer[];
  /** What the project starts an experiment with, to say so when it was changed. */
  projectDefaults?: Plan['analysis'] | undefined;
}>();
const mayBeReset = useMayReset();
const plan = defineModel<Plan>({ required: true });
const session = useSession();
const mayView = () => holds(session.value, 'model.view');
const { data: judges, failure } = useJudges(mayView);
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
const changedMark = computed(
  () => plan.value.analysis.rubricPassMark !== (props.projectDefaults?.rubricPassMark ?? null),
);
const changedJudge = computed(
  () =>
    plan.value.analysis.judgeModelEntryId !== (props.projectDefaults?.judgeModelEntryId ?? null),
);
const defaultMark = computed(() => {
  const mark = props.projectDefaults?.rubricPassMark;
  return mark == null ? 'each task’s own' : String(mark);
});
const defaultJudge = computed(() => {
  const id = props.projectDefaults?.judgeModelEntryId;
  return judges.value?.find((j) => j.modelEntryId === id)?.name ?? 'platform default';
});
function reset(key: 'rubricPassMark' | 'judgeModelEntryId') {
  plan.value.analysis = { ...plan.value.analysis, [key]: props.projectDefaults?.[key] ?? null };
}
const passMark = computed({
  get: () => plan.value.analysis.rubricPassMark ?? '',
  set: (n: number | string) => {
    plan.value.analysis.rubricPassMark = n === '' ? null : Number(n);
  },
});
</script>
<template>
  <FormRow label="Rubric pass mark (%)"
    ><template #hint
      ><p class="muted">
        <template v-if="!changedMark"
          >{{ projectDefaults ? 'Project' : 'Platform default' }}. Empty keeps each task’s
          own</template
        ><template v-else
          >This experiment. Default: {{ defaultMark }}
          <button
            v-if="mayBeReset"
            class="link"
            type="button"
            aria-label="Reset rubric pass mark"
            @click="reset('rubricPassMark')"
          >
            Reset
          </button></template
        >
      </p></template
    ><template #default="{ labelledBy }"
      ><input
        v-model.number="passMark"
        class="input"
        type="number"
        step="any"
        min="0.01"
        max="100"
        placeholder="Each task’s own"
        :aria-labelledby="labelledBy" /></template
  ></FormRow>
  <FormRow v-if="mayView()" label="Judge"
    ><template #hint
      ><p class="muted">
        <span v-if="!changedJudge">{{ projectDefaults ? 'Project' : 'Platform default' }}</span>
        <template v-else
          >This experiment. Default: {{ defaultJudge }}
          <button
            v-if="mayBeReset"
            class="link"
            type="button"
            aria-label="Reset judge"
            @click="reset('judgeModelEntryId')"
          >
            Reset
          </button></template
        >
      </p></template
    ><template #default="{ labelledBy }"
      ><select
        v-model="plan.analysis.judgeModelEntryId"
        class="input"
        :aria-labelledby="labelledBy"
      >
        <option :value="null">
          {{ assigned ? assigned.name + ', platform default' : 'No calibrated default' }}
        </option>
        <option v-for="judge in eligible" :key="judge.modelEntryId" :value="judge.modelEntryId">
          {{ judge.name }}
        </option>
      </select></template
    ></FormRow
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <StateLine v-if="judges && plan.analysis.judgeModelEntryId && !selected?.eligible" tone="bad"
    >The chosen judge is unavailable or no longer calibrated.</StateLine
  >
  <AppNote v-if="overlaps" tone="warn">
    The judge is a model under comparison or shares its family. It may favour its own family.
  </AppNote>
</template>
