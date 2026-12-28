<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Options } from '@goblet/api/allowed-options';
import {
  harnessSettingsSchema,
  modelSettingsSchema,
  type ConfigSelection,
  type ConfigPair,
  type ConfigOverrides,
  type ModelSettings,
  type HarnessSettings,
} from '@goblet/api/config';
import { holds, useSession } from '../access/session';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ModelFields from '../configs/ModelFields.vue';
import HarnessFields from '../configs/HarnessFields.vue';
import { versionSchema } from '../configs/library';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PairFields from './PairFields.vue';
import type { Choices } from './answers';

const props = defineProps<{
  projectId: string;
  options: Choices;
  disabled: boolean;
  allowed?: Options | undefined;
}>();
const setup = defineModel<ConfigSelection>({ required: true });
const root = '/projects/' + props.projectId;
const session = useSession();
const maySave = computed(() => holds(session.value, 'config.edit', props.projectId));
const models = computed(() => props.options.modelConfigs);
const harnesses = computed(() => props.options.harnessConfigs);
const model = computed(() =>
  models.value.find((v) => v.versionId === setup.value.modelConfigVersionId),
);
const harness = computed(() =>
  harnesses.value.find((v) => v.versionId === setup.value.harnessConfigVersionId),
);

// Preserve the other side's private edits on a swap or an explicit save.
const modelChanges = computed(() =>
  Object.fromEntries(
    Object.entries(setup.value.overrides ?? {}).filter(([key]) => key in modelSettingsSchema.shape),
  ),
);
const harnessChanges = computed(() =>
  Object.fromEntries(
    Object.entries(setup.value.overrides ?? {}).filter(
      ([key]) => key in harnessSettingsSchema.shape,
    ),
  ),
);
function select(pair: ConfigPair, overrides: ConfigOverrides) {
  setup.value = {
    modelConfigVersionId: pair.modelConfigVersionId,
    harnessConfigVersionId: pair.harnessConfigVersionId,
    ...(Object.keys(overrides).length && { overrides }),
  };
}
const pair = computed<ConfigPair>({
  get: () => ({
    modelConfigVersionId: setup.value.modelConfigVersionId,
    harnessConfigVersionId: setup.value.harnessConfigVersionId,
  }),
  set: (next) => {
    select(
      next,
      next.modelConfigVersionId === setup.value.modelConfigVersionId
        ? modelChanges.value
        : harnessChanges.value,
    );
  },
});
function changes(base: ModelSettings | HarnessSettings, edited: ModelSettings | HarnessSettings) {
  const current = new Map(Object.entries(base));
  return Object.fromEntries(
    Object.entries(edited).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(current.get(key)),
    ),
  );
}
const defaults = computed<HarnessSettings>(() => ({
  skills: 'own_and_profile',
  memoryMode: 'off',
  stepBudget: 30,
  tokenBudget: 200000,
  tools: null,
  ...harness.value?.settings,
  instructions: harness.value?.settings.instructions ?? '',
  skillVersionIds: harness.value?.settings.skillVersionIds ?? [],
  seedMemoryVersionId: harness.value?.settings.seedMemoryVersionId ?? null,
}));
const modelSettings = computed<ModelSettings>({
  get: () => ({
    temperature: null,
    maxOutputTokens: null,
    thinkingEffort: null,
    ...model.value?.settings,
    ...modelChanges.value,
  }),
  set: (next: ModelSettings) => {
    if (model.value)
      select(pair.value, { ...harnessChanges.value, ...changes(model.value.settings, next) });
  },
});
const harnessSettings = computed<HarnessSettings>({
  get: () => ({ ...defaults.value, ...harnessChanges.value }),
  set: (next: HarnessSettings) => {
    if (harness.value)
      select(pair.value, { ...modelChanges.value, ...changes(defaults.value, next) });
  },
});
const saving = ref<'model' | 'harness'>();
const reason = ref('');
const { run, busy, failure } = useAction();
const source = computed(() => (saving.value === 'model' ? model.value : harness.value));
const latest = computed(() =>
  (saving.value === 'model' ? models.value : harnesses.value).find(
    (v) => v.configId === source.value?.configId,
  ),
);
function save() {
  return run(async () => {
    const base = source.value;
    if (!base || !latest.value || !saving.value) return;
    const path = root + '/' + saving.value + '-configs';
    const content =
      'model' in base
        ? { modelEntryVersionId: base.modelEntryVersionId, settings: modelSettings.value }
        : { harnessBuildId: base.harnessBuildId, settings: harnessSettings.value };
    const version = await callApi('POST', path + '/' + base.configId + '/versions', {
      answer: versionSchema,
      body: {
        ...content,
        baseVersionId: latest.value.versionId,
        basedOnVersionId: base.versionId,
        reason: reason.value,
      },
    });
    await Promise.all(
      [
        path,
        path + '/' + base.configId,
        root + '/' + saving.value + '-config-versions',
        root + '/chat-options',
      ].map((url) => queryClient.invalidateQueries({ queryKey: ['answer', url] })),
    );
    pair.value =
      'model' in version
        ? { ...pair.value, modelConfigVersionId: version.versionId }
        : { ...pair.value, harnessConfigVersionId: version.versionId };
    saving.value = undefined;
    reason.value = '';
  });
}
</script>
<template>
  <AppCard>
    <fieldset class="stack" :disabled>
      <PairFields v-model="pair" :models :harnesses />
      <slot name="summary" />
      <details v-if="model">
        <summary>
          Model settings{{ Object.keys(modelChanges).length ? ' · Private changes' : '' }}
        </summary>
        <ModelFields v-model="modelSettings" v-bind="allowed ? { options: allowed } : {}" />
        <div v-if="Object.keys(modelChanges).length" class="page-actions">
          <button class="button" type="button" @click="select(pair, harnessChanges)">
            Reset model settings
          </button>
          <button v-if="maySave" class="button" type="button" @click="saving = 'model'">
            Save model version
          </button>
        </div>
      </details>
      <details v-if="harness">
        <summary>
          Harness settings{{ Object.keys(harnessChanges).length ? ' · Private changes' : '' }}
        </summary>
        <HarnessFields
          v-model="harnessSettings"
          :project-id
          v-bind="allowed ? { options: allowed } : {}"
        />
        <div v-if="Object.keys(harnessChanges).length" class="page-actions">
          <button class="button" type="button" @click="select(pair, modelChanges)">
            Reset harness settings
          </button>
          <button v-if="maySave" class="button" type="button" @click="saving = 'harness'">
            Save harness version
          </button>
        </div>
      </details>
      <slot />
    </fieldset>
  </AppCard>
  <ModalDialog
    v-if="saving && source"
    :title="'New ' + saving + ' version'"
    @close="
      saving = undefined;
      failure = undefined;
    "
  >
    <form id="save-playground" class="stack" @submit.prevent="save">
      <p>
        Save changes to {{ source.name }} v{{ source.number }} as a new version. Existing
        deployments keep their versions.
      </p>
      <p v-if="source.versionId !== latest?.versionId">
        The latest version is v{{ latest?.number }}. The new version will start from these
        Playground settings.
      </p>
      <FormField v-slot="{ field }" label="Change note"
        ><input v-bind="field" v-model.trim="reason" required maxlength="500"
      /></FormField>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button class="button primary" form="save-playground" :disabled="busy || !reason">
        Save version
      </button>
      <button class="button" type="button" :disabled="busy" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
<style scoped>
fieldset {
  min-width: 0;
  margin: 0;
}
details[open] > * + * {
  margin-top: 10px;
}
</style>
