<script setup lang="ts">
import { allowedOptions } from '@goblet/api/allowed-options';
import { withOutputLimit } from '@goblet/api/capabilities';
import { modelSettingsSchema, type ModelConfigVersion } from '@goblet/api/config';
import { modelSchema, modelVersionSchema } from '@goblet/api/models';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModelFields from './ModelFields.vue';
import SaveConfig from './SaveConfig.vue';
import { problems, type Version } from './library';

const props = defineProps<{
  root: string;
  source: ModelConfigVersion | undefined;
  latest: Version | undefined;
}>();
const { data: models, failure, retry } = useAnswer(() => '/model-entries', modelSchema.array());
const approved = computed(() => models.value?.filter((m) => m.state === 'approved'));
const entryId = ref(props.source?.modelEntryId);
const modelId = computed({
  get: () => entryId.value ?? approved.value?.[0]?.id,
  set: (id) => {
    entryId.value = id;
    chosen.value = undefined;
  },
});
const model = computed(() => models.value?.find((m) => m.id === modelId.value));
const {
  data: versions,
  failure: noVersions,
  retry: retryVersions,
} = useAnswer(
  () => (modelId.value ? '/model-entries/' + modelId.value + '/versions' : undefined),
  modelVersionSchema.array(),
);
const chosen = ref(props.source?.modelEntryVersionId);
const versionId = computed({
  get: () => chosen.value ?? model.value?.currentVersion.id,
  set: (id) => (chosen.value = id),
});
const version = computed(() => versions.value?.find((v) => v.id === versionId.value));
const settings = ref(
  modelSettingsSchema.parse(
    props.source?.settings ?? { temperature: null, thinkingEffort: null, maxOutputTokens: null },
  ),
);
const options = computed(() => {
  const entry = version.value?.content;
  if (!entry) return {};
  const { capabilities, maxOutputTokens } = entry;
  const options = allowedOptions({ model: withOutputLimit(capabilities, maxOutputTokens) });
  if (options.maxOutputTokens && maxOutputTokens !== null)
    options.maxOutputTokens.max = Math.min(
      maxOutputTokens,
      options.maxOutputTokens.max ?? Infinity,
    );
  return options;
});
const errors = computed(() => problems(modelSettingsSchema, settings.value, options.value));
const content = computed(() => ({
  modelEntryVersionId: versionId.value ?? '',
  settings: settings.value,
}));
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!approved" />
  <ErrorNote v-else-if="!approved.length">Ask an admin to approve a model entry first.</ErrorNote>
  <SaveConfig
    v-else
    :pin="model&&version?model.name+' v'+version.number:'Unavailable'"
    :root
    :source
    :latest
    :content
    :errors
    :disabled="!version || model?.state !== 'approved' || !!noVersions"
  >
    <template #pin>
      <div class="fields">
        <FormField v-slot="{ field }" label="Model entry">
          <select v-bind="field" v-model="modelId">
            <option
              v-if="source && model?.state !== 'approved'"
              :value="source.modelEntryId"
              disabled
            >
              {{ source.model }} (unavailable)
            </option>
            <option v-for="m in approved" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </FormField>
        <FormField v-slot="{ field }" label="Model entry version">
          <select v-bind="field" v-model="versionId">
            <option v-for="v in versions" :key="v.id" :value="v.id">
              Version {{ v.number }}{{ v.id === model?.currentVersion.id ? ' · Current' : '' }}
            </option>
          </select>
        </FormField>
      </div>
      <AppNote v-if="source?.warning && versionId === source.modelEntryVersionId" tone="warn">{{
        source.warning
      }}</AppNote>
      <AppNote v-else-if="model?.warning" tone="warn">{{ model.warning }}</AppNote>
      <ErrorNote v-if="noVersions" :retry="retryVersions">{{ noVersions }}</ErrorNote>
      <p v-else-if="version" class="muted">
        Real model {{ version.content.realModel ?? 'unknown' }} · {{ version.note }}
      </p>
      <ErrorNote v-else-if="versions">Choose an available entry version.</ErrorNote>
      <LoadingState v-else />
    </template>
    <template #default="{ errors: issues }">
      <AppCard title="Per-call settings"
        ><ModelFields v-model="settings" :options :errors="issues"
      /></AppCard>
    </template>
  </SaveConfig>
</template>
