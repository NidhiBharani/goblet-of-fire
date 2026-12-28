<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  defaultsSchema,
  setDefaultsSchema,
  type SetDefaults,
} from '@goblet/api/experiment-options';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { harnessBuildListSchema, settingNames } from '@goblet/api/config';
import { modelSchema } from '@goblet/api/models';
import { emptyPlan, planSchema, type Plan } from '@goblet/api/plan';
import { reviewPlan } from '@goblet/api/plan-review';
import { nameOfSetting, settingsReviewSchema } from '@goblet/api/plan-settings';
import type { Options } from '@goblet/api/allowed-options';

import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { useCoverage } from '../configs/coverage';
import { fields, compatible } from '../configs/options';
import PairSupport from '../configs/PairSupport.vue';
import SettingControl from '../configs/SettingControl.vue';
import SettingsForm from '../experiments/SettingsForm.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import FormRow from '../ui/FormRow.vue';
import LoadingState from '../ui/LoadingState.vue';
import { harnessBuild, inWords } from '../ui/words';

/** What a new experiment of the project starts with. The board's few come first, the rest is folded. */
const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/defaults';

const { data: saved, failure: readFailure, retry, readAgain } = useAnswer(path, defaultsSchema);
const {
  data: limits,
  failure: noLimits,
  retry: retryLimits,
} = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const {
  data: builds,
  failure: noBuilds,
  retry: retryBuilds,
} = useAnswer(() => '/harness-builds', harnessBuildListSchema);
const {
  data: models,
  failure: noModels,
  retry: retryModels,
} = useAnswer(() => '/model-entries', modelSchema.array());
const { data: coverage } = useCoverage(props.projectId);
const { busy, failure, notice, run } = useAction();
const refusal = computed(
  () => readFailure.value ?? noLimits.value ?? noBuilds.value ?? noModels.value,
);
const folded = fields.filter((key) => key !== 'memoryMode');
const draft = ref<SetDefaults>();
const plan = ref<Plan>();
const options = ref<Options>();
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
function support(next: Options | undefined) {
  options.value = next;
  const d = draft.value;
  if (
    next &&
    d &&
    (d.harnessBuildId !== saved.value?.harnessBuildId ||
      d.modelEntryId !== saved.value.modelEntryId)
  )
    d.settings = compatible(next, d.settings);
}
function save() {
  return run(async () => {
    if (!draft.value || !plan.value) return;
    const { execution, analysis, trialsPerTask } = plan.value;
    // Review policy owns the starting mode and can be saved independently on this page.
    const { reviewMode } = await callApi('GET', path(), { answer: defaultsSchema });
    const body = setDefaultsSchema.parse({
      ...draft.value,
      ...(!draft.value.harnessBuildId &&
      !draft.value.modelEntryId &&
      draft.value.settings.profiles.mode === 'each_agents_own'
        ? { settings: { ...draft.value.settings, profiles: { mode: 'none' } } }
        : {}),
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
/** Without both there is no config to set. */
const config = computed(() =>
  draft.value?.harnessBuildId && draft.value.modelEntryId ? options.value : undefined,
);
function problemName(field: string): string {
  if (field === 'harnessBuildId') return 'Harness build';
  if (field === 'modelEntryId') return 'Model';
  const setting = settingsReviewSchema.shape.settings.keyof().safeParse(field).data;
  return setting ? nameOfSetting(setting) : inWords(field);
}
/** A saved default that can no longer be chosen still has to be read. */
const goneBuild = computed(() => {
  const id = draft.value?.harnessBuildId;
  return !!id && !!builds.value && !builds.value.some((b) => b.id === id);
});
/** The browser cannot point at a field that is folded away, so its group opens. */
function unfold({ target }: Event) {
  const group = target instanceof Element ? target.closest('details') : null;
  if (group) group.open = true;
}
</script>

<template>
  <AppCard title="Experiment defaults">
    <ErrorNote v-if="refusal" :retry="[retry, retryLimits, retryBuilds, retryModels]">{{
      refusal
    }}</ErrorNote>
    <LoadingState v-else-if="!saved || !limits || !builds || !models" />
    <form
      v-if="draft && plan && limits && review"
      class="stack"
      @submit.prevent="save"
      @invalid.capture="unfold"
    >
      <div class="fields">
        <FormField v-slot="{ field }" label="Harness build"
          ><select v-bind="field" v-model="draft.harnessBuildId">
            <option :value="null">None</option>
            <option v-if="goneBuild" :value="draft.harnessBuildId" disabled>
              Unavailable build
            </option>
            <option v-for="b in builds" :key="b.id" :value="b.id">{{ harnessBuild(b) }}</option>
          </select></FormField
        >
        <FormField v-slot="{ field }" label="Model"
          ><select v-bind="field" v-model="draft.modelEntryId">
            <option :value="null">None</option>
            <option
              v-for="m in models"
              :key="m.id"
              :disabled="m.state !== 'approved'"
              :value="m.id"
            >
              {{ m.state === 'approved' ? m.name : `${m.name} (${m.state})` }}
            </option>
          </select></FormField
        >
        <FormField v-if="config" v-slot="{ field }" :label="settingNames.memoryMode">
          <SettingControl
            field="memoryMode"
            :options="config"
            :profiles="[]"
            :settings="draft.settings"
            :control="field"
            @change="draft.settings = $event"
          />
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
      <PairSupport
        v-if="draft.harnessBuildId && draft.modelEntryId"
        :pair="{ harnessBuildId: draft.harnessBuildId, modelEntryId: draft.modelEntryId }"
        @loaded="support"
      />
      <p v-else class="muted">
        With a harness build and a model, a new experiment also starts with a baseline.
      </p>
      <div class="rows">
        <details v-if="config">
          <summary>Config</summary>
          <FormRow v-for="key in folded" :key="key" :label="settingNames[key]">
            <div class="control">
              <SettingControl
                :field="key"
                :options="config"
                :profiles="coverage?.profiles ?? []"
                :build-id="draft.harnessBuildId ?? undefined"
                :settings="draft.settings"
                :limit="limits.limits.tokensPerTrial"
                @change="draft.settings = $event"
              />
            </div>
          </FormRow>
        </details>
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

.control {
  width: 260px;
  max-width: 100%;
}
</style>
