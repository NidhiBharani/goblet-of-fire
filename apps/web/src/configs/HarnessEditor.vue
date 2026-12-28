<script setup lang="ts">
import { allowedOptions } from '@goblet/api/allowed-options';
import { capabilityVersionSchema } from '@goblet/api/capabilities';
import {
  harnessConfigChangeSchema,
  harnessSettingsSchema,
  harnessBuildListSchema,
  type HarnessConfigVersion,
} from '@goblet/api/config';
import { experimentLimitsSchema } from '@goblet/api/experiment-limits';
import { computed, ref, watch } from 'vue';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { harnessBuild } from '../ui/words';
import HarnessFields from './HarnessFields.vue';
import SaveConfig from './SaveConfig.vue';
import { type PrivateDraft, problems, type Version } from './library';

const props = defineProps<{
  projectId: string;
  root: string;
  source: HarnessConfigVersion | undefined;
  latest: Version | undefined;
}>();
const { data: builds, failure, retry } = useAnswer(() => '/harness-builds', harnessBuildListSchema);
const {
  data: limits,
  failure: noLimits,
  retry: retryLimits,
} = useAnswer(
  () => '/experiment-limits/token-budget',
  experimentLimitsSchema.pick({ tokensPerTrial: true }),
);
const limit = computed(() => limits.value?.tokensPerTrial ?? 200000);
const buildId = ref(props.source?.harnessBuildId);
watch(
  builds,
  (installed) => {
    buildId.value ??= installed?.findLast((b) => b.name === installed[0]?.name)?.id;
  },
  { immediate: true },
);
const build = computed(() => builds.value?.find((b) => b.id === buildId.value));
const {
  data: entries,
  failure: noEntries,
  retry: retryEntries,
} = useAnswer(
  () =>
    build.value
      ? '/capability-entries/adapter/' + encodeURIComponent(build.value.name) + '/versions'
      : undefined,
  capabilityVersionSchema.array(),
);
const adapter = computed(
  () => entries.value?.find((v) => v.harnessVersions.includes(build.value?.version ?? ''))?.entry,
);
const options = computed(() => (adapter.value ? allowedOptions({ adapter: adapter.value }) : {}));
const settings = ref(
  harnessSettingsSchema.parse(
    props.source?.settings ?? {
      stepBudget: 30,
      tokenBudget: 200000,
      skills: 'own_and_profile',
      memoryMode: 'off',
      tools: null,
      instructions: '',
      skillVersionIds: [],
      seedMemoryVersionId: null,
    },
  ),
);
function resume(draft: PrivateDraft) {
  const saved = harnessConfigChangeSchema
    .omit({ baseVersionId: true, reason: true })
    .safeParse(draft.content);
  if (!saved.success) return;
  buildId.value = saved.data.harnessBuildId;
  settings.value = saved.data.settings;
}
const invalid = ref(false);
const errors = computed(() => {
  const errors = problems(harnessSettingsSchema, settings.value, options.value);
  if (settings.value.tokenBudget > limit.value)
    errors.tokenBudget = 'Use at most ' + limit.value.toLocaleString('en') + ' tokens per trial.';
  return errors;
});
const content = computed(() => ({ harnessBuildId: buildId.value ?? '', settings: settings.value }));
</script>
<template>
  <ErrorNote v-if="failure || noLimits" :retry="[retry, retryLimits]">{{
    failure || noLimits
  }}</ErrorNote>
  <LoadingState v-else-if="!builds || !limits" />
  <ErrorNote v-else-if="!builds.length">Ask an admin to install a harness build first.</ErrorNote>
  <SaveConfig
    v-else
    :project-id
    :pin="build ? harnessBuild(build) : 'Unavailable'"
    :root
    :source
    :latest
    :content
    :errors
    :disabled="!build || !adapter || !!noEntries || invalid"
    @resume="resume"
  >
    <template #pin>
      <FormField
        v-slot="{ field }"
        label="Harness build"
        :error="!build ? 'This build is unavailable. Choose an installed build.' : undefined"
      >
        <select v-bind="field" v-model="buildId">
          <option v-if="!build && source" :value="source.harnessBuildId" disabled>
            {{ harnessBuild(source.harness) }} (unavailable)
          </option>
          <option v-for="b in builds" :key="b.id" :value="b.id">{{ harnessBuild(b) }}</option>
        </select>
      </FormField>
      <ErrorNote v-if="noEntries" :retry="retryEntries">{{ noEntries }}</ErrorNote>
      <LoadingState v-else-if="build && !entries" />
      <ErrorNote v-else-if="build && !adapter"
        >This build has no adapter entry. Choose another installed build.</ErrorNote
      >
    </template>
    <template #default="{ errors: issues }">
      <HarnessFields
        v-model="settings"
        :project-id
        :options
        :limit
        :errors="issues"
        manage
        @invalid="invalid = $event"
      />
    </template>
  </SaveConfig>
</template>
