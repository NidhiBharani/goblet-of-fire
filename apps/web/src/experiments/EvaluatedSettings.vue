<script setup lang="ts">
import { computed } from 'vue';
import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  type ModelSettings,
  type HarnessSettings,
} from '@goblet/api/config';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { harnessValues, modelValues, pin } from '../configs/library';
import { useResources } from '../configs/resources';
import { configVersionName } from '../ui/words';
import ValueChange from '../ui/ValueChange.vue';
import ErrorNote from '../ui/ErrorNote.vue';

const props = defineProps<{
  projectId: string;
  modelId: string;
  harnessId: string;
  model: ModelSettings;
  harness: HarnessSettings;
}>();
const session = useSession();
const root = '/projects/' + props.projectId;
const canRead = computed(() => holds(session.value, 'config.view', props.projectId));
// Read the exact source, including archived versions no longer offered in the library.
const modelVersion = useAnswer(
  () => (canRead.value ? root + '/model-config-versions/' + props.modelId : undefined),
  modelConfigVersionSchema,
);
const harnessVersion = useAnswer(
  () => (canRead.value ? root + '/harness-config-versions/' + props.harnessId : undefined),
  harnessConfigVersionSchema,
);
const { resourceName } = useResources(props.projectId, canRead.value, true);
const versions = computed(() =>
  [modelVersion.data.value, harnessVersion.data.value].flatMap((v) => (v ? [v] : [])),
);
const fields = computed(() => {
  const source: Record<string, string> = {
    ...(modelVersion.data.value && modelValues(modelVersion.data.value.settings)),
    ...(harnessVersion.data.value &&
      harnessValues(harnessVersion.data.value.settings, resourceName)),
  };
  const effective = { ...modelValues(props.model), ...harnessValues(props.harness, resourceName) };
  return Object.entries(effective).map(([name, value]) => ({
    name,
    value,
    before: source[name],
    changed: source[name] !== undefined && source[name] !== value,
  }));
});
const changes = computed(() => fields.value.filter((f) => f.changed));
const failure = computed(() => modelVersion.failure.value ?? harnessVersion.failure.value);
</script>
<template>
  <div class="stack">
    <ErrorNote v-if="failure" :retry="[modelVersion.retry.value, harnessVersion.retry.value]">{{
      failure
    }}</ErrorNote>
    <p v-for="version in versions" :key="version.versionId">
      <RouterLink
        class="link"
        :to="
          root +
          ('model' in version ? '/model-configs/' : '/harness-configs/') +
          version.configId +
          '/' +
          version.versionId
        "
        >{{ configVersionName(version) }}</RouterLink
      >
      <span class="muted"> · {{ pin(version) }}</span>
    </p>
    <dl v-if="changes.length" class="values">
      <template v-for="change in changes" :key="change.name">
        <dt>{{ change.name }}</dt>
        <dd><ValueChange :before="change.before" :after="change.value" /></dd>
      </template>
    </dl>
    <details>
      <summary>Effective settings</summary>
      <dl class="values">
        <template v-for="f in fields" :key="f.name">
          <dt>{{ f.name }}</dt>
          <dd>{{ f.value }}</dd>
        </template>
      </dl>
    </details>
  </div>
</template>
<style scoped>
.values {
  --label-width: 118px;
}
dd {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
