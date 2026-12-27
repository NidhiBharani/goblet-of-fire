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
import type { Options } from '@goblet/api/allowed-options';
import { holds, useSession } from '../access/session';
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
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import FormRow from '../ui/FormRow.vue';

const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/defaults';
const session = useSession();
const { data: saved, failure: readFailure, readAgain } = useAnswer(path, defaultsSchema);
const { data: limits, failure: noLimits } = useAnswer(
  () => '/experiment-limits',
  limitsInForceSchema,
);
const { data: builds, failure: noBuilds } = useAnswer(
  () => '/harness-builds',
  harnessBuildListSchema,
);
const { data: models, failure: noModels } = useAnswer(() => '/model-entries', modelSchema.array());
const { data: coverage } = useCoverage(props.projectId);
const { busy, failure, notice, run } = useAction();
const draft = ref<SetDefaults>();
const plan = ref<Plan>();
const options = ref<Options>();
watch(
  saved,
  (data) => {
    if (!data) return;
    const { problems, ...values } = data;
    draft.value = setDefaultsSchema.parse(values);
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
  agents: [],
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
      d.modelEntryId !== saved.value?.modelEntryId)
  )
    d.settings = compatible(next, d.settings);
}
function save() {
  return run(async () => {
    if (!draft.value || !plan.value) return;
    const { execution, analysis, trialsPerTask } = plan.value;
    const body = setDefaultsSchema.parse({ ...draft.value, execution, analysis, trialsPerTask });
    await callApi('PUT', path(), { body, answer: defaultsSchema });
    await readAgain();
    return 'Experiment defaults saved.';
  });
}
</script>
<template>
  <AppCard title="Experiment defaults">
    <ErrorNote v-if="failure || readFailure || noLimits || noBuilds || noModels">{{
      failure || readFailure || noLimits || noBuilds || noModels
    }}</ErrorNote>
    <template v-if="saved">
      <AppNote v-for="problem in saved.problems" :key="problem.field + problem.reason" tone="warn"
        >Invalid default · {{ problem.field }} · {{ problem.reason }}</AppNote
      >
      <p v-if="!saved.problems.length" class="muted">All defaults are current</p>
    </template>
    <form v-if="draft && plan && limits && review" class="stack" @submit.prevent="save">
      <div class="fields">
        <FormField label="Harness build" v-slot="{ field }"
          ><select v-bind="field" v-model="draft.harnessBuildId">
            <option :value="null">None</option>
            <option v-for="b in builds" :key="b.id" :value="b.id">
              {{ b.name }} {{ b.version }}
            </option>
          </select></FormField
        >
        <FormField label="Model" v-slot="{ field }"
          ><select v-bind="field" v-model="draft.modelEntryId">
            <option :value="null">None</option>
            <option
              v-for="m in models"
              :key="m.id"
              :disabled="m.state !== 'approved'"
              :value="m.id"
            >
              {{ m.name }}
            </option>
          </select></FormField
        >
        <FormField
          v-if="holds(session, 'policy.edit')"
          label="Default review mode"
          v-slot="{ field }"
          ><select v-bind="field" v-model="draft.reviewMode">
            <option value="ai_and_human">AI and human</option>
            <option value="ai_only">AI only</option>
            <option value="human_only">Human only</option>
            <option value="none">No review</option>
          </select></FormField
        >
      </div>
      <template v-if="draft.harnessBuildId && draft.modelEntryId">
        <PairSupport
          :pair="{ harnessBuildId: draft.harnessBuildId, modelEntryId: draft.modelEntryId }"
          @loaded="support"
        />
        <details v-if="options">
          <summary>Config settings</summary>
          <FormRow v-for="key in fields" :key="key" :label="settingNames[key]">
            <div>
              <SettingControl
                :field="key"
                :options
                :profiles="coverage?.profiles ?? []"
                :settings="draft.settings"
                :limit="limits.limits.tokensPerTrial"
                @change="draft.settings = $event"
              />
            </div>
          </FormRow>
        </details>
      </template>
      <SettingsForm defaults v-model:plan="plan" :configs="[]" :limits :basis :review />
      <div class="page-actions">
        <button class="button" :disabled="busy">Save defaults</button
        ><AppNote v-if="notice" announce tone="good">{{ notice }}</AppNote>
      </div>
    </form>
  </AppCard>
</template>
