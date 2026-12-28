<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  defaultsSchema,
  setDefaultsSchema,
  type SetDefaults,
} from '@goblet/api/experiment-options';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { modelConfigVersionSchema, harnessConfigVersionSchema } from '@goblet/api/config';
import { emptyPlan, planSchema, type Plan } from '@goblet/api/plan';
import { reviewPlan } from '@goblet/api/plan-review';
import { nameOfSetting, settingsReviewSchema } from '@goblet/api/plan-settings';

import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import SettingsForm from '../experiments/SettingsForm.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionName, inWords } from '../ui/words';

/** What a new experiment of the project starts with. The board's few come first, the rest is folded. */
const props = defineProps<{ projectId: string }>();
const root = () => '/projects/' + props.projectId;
const path = () => root() + '/defaults';

const { data: saved, failure: readFailure, retry, readAgain } = useAnswer(path, defaultsSchema);
const {
  data: limits,
  failure: noLimits,
  retry: retryLimits,
} = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const {
  data: harnesses,
  failure: noHarnesses,
  retry: retryHarnesses,
} = useAnswer(() => root() + '/harness-config-versions', harnessConfigVersionSchema.array());
const {
  data: models,
  failure: noModels,
  retry: retryModels,
} = useAnswer(() => root() + '/model-config-versions', modelConfigVersionSchema.array());
const { busy, failure, notice, run } = useAction();
const refusal = computed(
  () => readFailure.value ?? noLimits.value ?? noHarnesses.value ?? noModels.value,
);
const draft = ref<SetDefaults>();
const plan = ref<Plan>();
watch(
  saved,
  (data) => {
    if (!data) return;
    draft.value = setDefaultsSchema.strip().parse(data);
    plan.value = planSchema.parse({
      ...emptyPlan,
      analysis: data.analysis,
      execution: data.execution,
      trialsPerTask: data.trialsPerTask,
    });
  },
  { immediate: true },
);
const basis = computed(() => ({
  tasks: [],
  configVersions: [],
  modelEntries: [],
  harnessBuilds: [],
  executionDefaults: saved.value?.execution ?? emptyPlan.execution,
  projectDefaults: saved.value ?? null,
  limits: limits.value ?? null,
}));
const review = computed(() => plan.value && reviewPlan(plan.value, basis.value));
function save() {
  return run(async () => {
    if (!draft.value || !plan.value) return;
    const { execution, analysis, trialsPerTask } = plan.value;
    // Review policy owns the starting mode and can be saved independently on this page.
    const { reviewMode } = await callApi('GET', path(), { answer: defaultsSchema });
    const body = setDefaultsSchema.parse({
      ...draft.value,
      execution,
      analysis,
      trialsPerTask,
      reviewMode,
    });
    await callApi('PUT', path(), { body, answer: defaultsSchema });
    await readAgain();
    return 'Experiment defaults saved.';
  });
}
const selectedModel = computed(() =>
  models.value?.find((m) => m.versionId === draft.value?.modelConfigVersionId),
);
const selectedHarness = computed(() =>
  harnesses.value?.find((h) => h.versionId === draft.value?.harnessConfigVersionId),
);
function problemName(field: string): string {
  const setting = settingsReviewSchema.shape.settings.keyof().safeParse(field).data;
  return setting ? nameOfSetting(setting) : inWords(field);
}
/** The browser cannot point at a field that is folded away, so its group opens. */
function unfold({ target }: Event) {
  const group = target instanceof Element ? target.closest('details') : null;
  if (group) group.open = true;
}
</script>

<template>
  <AppCard title="Experiment defaults">
    <ErrorNote v-if="refusal" :retry="[retry, retryLimits, retryHarnesses, retryModels]">{{
      refusal
    }}</ErrorNote>
    <LoadingState v-else-if="!saved || !limits || !harnesses || !models" />
    <form
      v-else-if="draft && plan && review"
      class="stack"
      @submit.prevent="save"
      @invalid.capture="unfold"
    >
      <div class="fields">
        <FormField v-slot="{ field }" label="Model config version">
          <select v-bind="field" v-model="draft.modelConfigVersionId">
            <option :value="null">None</option>
            <option
              v-if="draft.modelConfigVersionId && !selectedModel"
              :value="draft.modelConfigVersionId"
              disabled
            >
              Unavailable model config
            </option>
            <option v-for="m in models" :key="m.versionId" :value="m.versionId">
              {{ configVersionName(m) }}
            </option>
          </select>
          <RouterLink v-if="!models.length" class="link" :to="root() + '/model-configs/new'"
            >New model config</RouterLink
          >
        </FormField>
        <FormField v-slot="{ field }" label="Harness config version">
          <select v-bind="field" v-model="draft.harnessConfigVersionId">
            <option :value="null">None</option>
            <option
              v-if="draft.harnessConfigVersionId && !selectedHarness"
              :value="draft.harnessConfigVersionId"
              disabled
            >
              Unavailable harness config
            </option>
            <option v-for="h in harnesses" :key="h.versionId" :value="h.versionId">
              {{ configVersionName(h) }}
            </option>
          </select>
          <RouterLink v-if="!harnesses.length" class="link" :to="root() + '/harness-configs/new'"
            >New harness config</RouterLink
          >
        </FormField>
        <FormField v-slot="{ field }" label="Trials per main task"
          ><input
            v-bind="field"
            v-model.number="plan.trialsPerTask.main"
            type="number"
            min="1"
            step="1"
            required
        /></FormField>
        <FormField v-slot="{ field }" label="Trials per other task"
          ><input
            v-bind="field"
            v-model.number="plan.trialsPerTask.other"
            type="number"
            min="1"
            step="1"
            required
        /></FormField>
      </div>
      <p class="muted">
        New experiments use these saved versions as their baseline. Choose None for both to start
        without a baseline.
      </p>
      <AppNote v-if="selectedModel?.warning" tone="warn">{{ selectedModel.warning }}</AppNote>
      <AppNote v-if="selectedHarness?.warning" tone="warn">{{ selectedHarness.warning }}</AppNote>
      <div class="rows">
        <SettingsForm v-model:plan="plan" defaults :configs="[]" :limits :basis :review />
      </div>
      <template v-if="saved">
        <AppNote v-if="saved.problems.length" tone="warn">
          <p v-for="problem in saved.problems" :key="problem.field + problem.reason">
            <b>{{ problemName(problem.field) }} cannot be used.</b>
            {{ problem.reason }}
          </p>
        </AppNote>
        <AppNote v-else tone="good">All defaults are current</AppNote>
      </template>
      <button class="button" :disabled="busy">Save defaults</button>
      <ActionNote :failure :notice />
    </form>
  </AppCard>
</template>

<style scoped>
.rows {
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

/* The groups of the settings form go on in the same list. */
.rows > :deep(.rows) {
  padding: 0;
}
</style>
