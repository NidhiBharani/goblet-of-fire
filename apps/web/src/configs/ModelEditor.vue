<script setup lang="ts">
import { allowedOptions, defaultOutputTokens } from '@goblet/api/allowed-options';
import { withOutputLimit } from '@goblet/api/capabilities';
import {
  modelConfigChangeSchema,
  modelSettingsSchema,
  type ModelConfigVersion,
} from '@goblet/api/config';
import { modelSchema, modelVersionSchema } from '@goblet/api/models';
import { computed, ref, watch } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModelFields from './ModelFields.vue';
import SaveConfig from './SaveConfig.vue';
import { type PrivateDraft, problems, type Version } from './library';

const props = defineProps<{
  projectId: string;
  root: string;
  source: ModelConfigVersion | undefined;
  latest: Version | undefined;
}>();
const { data: models, failure, retry } = useAnswer(() => '/model-entries', modelSchema.array());
const approved = computed(() => models.value?.filter((m) => m.state === 'approved'));
const modelId = ref(props.source?.modelEntryId);
const versionId = ref(props.source?.modelEntryVersionId);
// Only a deliberate model change should move the pin after the first choice.
watch(
  approved,
  (entries) => {
    if (!modelId.value && entries?.[0]) {
      modelId.value = entries[0].id;
      versionId.value = entries[0].currentVersion.id;
    }
  },
  { immediate: true },
);
const model = computed(() => models.value?.find((m) => m.id === modelId.value));
const {
  data: versions,
  failure: noVersions,
  retry: retryVersions,
} = useAnswer(
  () => (modelId.value ? '/model-entries/' + modelId.value + '/versions' : undefined),
  modelVersionSchema.array(),
);
const version = computed(() => versions.value?.find((v) => v.id === versionId.value));
const settings = ref(
  modelSettingsSchema.parse(
    props.source?.settings ?? { temperature: null, thinkingEffort: null, maxOutputTokens: null },
  ),
);
function resume(draft: PrivateDraft) {
  const saved = modelConfigChangeSchema
    .omit({ baseVersionId: true, reason: true })
    .safeParse(draft.content);
  if (!saved.success) return;
  modelId.value = draft.modelEntryId ?? props.source?.modelEntryId;
  versionId.value = saved.data.modelEntryVersionId;
  settings.value = saved.data.settings;
}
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
// Only follow the entry while the user has left the suggested value untouched.
let suggested: number | null = null;
watch(
  version,
  (entry) => {
    if (!entry || props.source || settings.value.maxOutputTokens !== suggested) return;
    suggested = defaultOutputTokens(options.value);
    settings.value.maxOutputTokens = suggested;
  },
  { immediate: true },
);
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
    :pin="model && version ? model.name + ' v' + version.number : 'Unavailable'"
    :root
    :project-id
    :source
    :latest
    :content
    :errors
    :disabled="!version || model?.state !== 'approved' || !!noVersions"
    @resume="resume"
  >
    <template #pin>
      <div class="fields">
        <FormField v-slot="{ field }" label="Model entry">
          <select v-bind="field" v-model="modelId" @change="versionId = model?.currentVersion.id">
            <option v-if="model && model.state !== 'approved'" :value="model.id" disabled>
              {{ model.name }} ({{ model.state }})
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
