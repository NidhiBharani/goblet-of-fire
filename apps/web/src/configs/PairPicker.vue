<script setup lang="ts">
import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  type ConfigPair,
} from '@goblet/api/config';
import { ref, watch, computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import { holds, useSession } from '../access/session';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateLine from '../ui/StateLine.vue';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionName } from '../ui/words';

const props = defineProps<{ base: string; prefix?: string; disabled?: boolean }>();
const pair = defineModel<ConfigPair | undefined>({ required: true });
const session = useSession();
const {
  data: models,
  failure: modelsFailed,
  retry: retryModels,
} = useAnswer(() => props.base + '/model-config-versions', modelConfigVersionSchema.array());
const {
  data: harnesses,
  failure: harnessesFailed,
  retry: retryHarnesses,
} = useAnswer(() => props.base + '/harness-config-versions', harnessConfigVersionSchema.array());
const model = ref(pair.value?.modelConfigVersionId);
const harness = ref(pair.value?.harnessConfigVersionId);
watch(
  () => props.base,
  () => {
    model.value = undefined;
    harness.value = undefined;
  },
);
const selectedModel = computed(() => models.value?.find((v) => v.versionId === model.value));
const selectedHarness = computed(() => harnesses.value?.find((v) => v.versionId === harness.value));
watch(
  [models, harnesses, model, harness],
  () => {
    model.value ??= models.value?.[0]?.versionId;
    harness.value ??= harnesses.value?.[0]?.versionId;
    const m = selectedModel.value,
      h = selectedHarness.value;
    if (!m || !h) {
      pair.value = undefined;
      return;
    }
    if (
      pair.value?.modelConfigVersionId !== m.versionId ||
      pair.value.harnessConfigVersionId !== h.versionId
    )
      pair.value = { modelConfigVersionId: m.versionId, harnessConfigVersionId: h.versionId };
  },
  { immediate: true },
);
</script>
<template>
  <ErrorNote v-if="modelsFailed || harnessesFailed" :retry="[retryModels, retryHarnesses]">{{
    modelsFailed || harnessesFailed
  }}</ErrorNote>
  <LoadingState v-else-if="!models || !harnesses" />
  <template v-else-if="!models.length || !harnesses.length">
    <span class="muted">A saved model and harness are required.</span>
    <template v-if="holds(session, 'config.edit', base.split('/').at(-1))">
      <RouterLink v-if="!models.length" class="link" :to="base + '/model-configs/new'"
        >New model config</RouterLink
      >
      <RouterLink v-if="!harnesses.length" class="link" :to="base + '/harness-configs/new'"
        >New harness config</RouterLink
      >
    </template>
  </template>
  <template v-else>
    <FormField
      v-slot="{ field }"
      :label="prefix ? prefix + ' model config version' : 'Model config version'"
      :error="!selectedModel ? 'Select an available version.' : undefined"
    >
      <select v-bind="field" v-model="model" :disabled>
        <option v-for="v in models" :key="v.versionId" :value="v.versionId">
          {{ configVersionName(v) }}
        </option></select
      ><StateLine v-if="selectedModel?.warning" tone="warn">{{ selectedModel.warning }}</StateLine>
    </FormField>
    <FormField
      v-slot="{ field }"
      :label="prefix ? prefix + ' harness config version' : 'Harness config version'"
      :error="!selectedHarness ? 'Select an available version.' : undefined"
    >
      <select v-bind="field" v-model="harness" :disabled>
        <option v-for="v in harnesses" :key="v.versionId" :value="v.versionId">
          {{ configVersionName(v) }}
        </option></select
      ><StateLine v-if="selectedHarness?.warning" tone="warn">{{
        selectedHarness.warning
      }}</StateLine>
    </FormField>
  </template>
</template>
