<script setup lang="ts">
import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  harnessSettingsSchema,
  configSettingsSchema,
} from '@goblet/api/config';
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { preselected, usePreview } from './setup';
import PairFields from './PairFields.vue';
import ConfigSummary from './ConfigSummary.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import CheckField from '../ui/CheckField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { madeOfVersion } from '../ui/words';
import { type Edit, channelName, deploymentTitles, selection } from './deployments';

const props = defineProps<{
  projectId: string;
  root: string;
  edit: Edit;
  channel: 'chat' | 'api';
}>();
const emit = defineEmits<{ close: []; saved: [id: string] }>();
const { edit } = props;
const row = 'row' in edit ? edit.row : undefined;
const choosing = edit.kind === 'New deployment' || edit.kind === 'Switch versions';
const route = useRoute();
const verify = choosing || edit.kind === 'Restore versions' || edit.kind === 'Enable deployment';
const {
  data: models,
  failure: modelFailure,
  retry: retryModels,
} = useAnswer(
  () => (choosing ? props.root + '/model-config-versions' : undefined),
  modelConfigVersionSchema.array(),
);
const {
  data: harnesses,
  failure: harnessFailure,
  retry: retryHarnesses,
} = useAnswer(
  () => (choosing ? props.root + '/harness-config-versions' : undefined),
  harnessConfigVersionSchema.array(),
);
const name = ref('');
const enabled = ref(false);
const target =
  edit.kind === 'Restore versions' ? edit.change.version : row ? selection(row)?.version : null;
const pair = ref(
  target
    ? {
        modelConfigVersionId: target.modelConfigVersionId ?? '',
        harnessConfigVersionId: target.harnessConfigVersionId ?? '',
      }
    : preselected(route.query),
);
const unchanged = computed(
  () =>
    edit.kind === 'Switch versions' &&
    pair.value.modelConfigVersionId === row?.modelConfigVersionId &&
    pair.value.harnessConfigVersionId === row.harnessConfigVersionId,
);
const { data: preview, failure: problem } = usePreview(
  props.root + '/deployments/preview',
  () => (verify ? pair.value : undefined),
  z.object({
    settings: configSettingsSchema,
    harnessSettings: harnessSettingsSchema.optional(),
    model: z.string(),
    harness: z.object({ name: z.string(), version: z.string() }),
    warnings: z.string().array(),
  }),
);
const blocked = computed(() => verify && (!preview.value || unchanged.value));
const calls = ref(row?.callsPerMinute);
const spend = ref(row?.dailySpendUsd);
const { run, busy, failure } = useAction();
function body() {
  switch (edit.kind) {
    case 'New deployment':
      return {
        name: name.value,
        channel: props.channel,
        enabled: enabled.value,
        ...pair.value,
      };
    case 'Switch versions':
      return pair.value;
    case 'Restore versions':
      return { restoreChangeId: edit.change.id };
    case 'Edit limits':
      return { callsPerMinute: calls.value, dailySpendUsd: spend.value };
    case 'Enable deployment':
    case 'Disable deployment':
      return { enabled: !edit.row.enabled };
  }
}
function save() {
  if (blocked.value) return;
  return run(async () => {
    const path =
      props.root +
      '/deployments' +
      (row ? '/' + row.id : '') +
      (edit.kind === 'Edit limits' ? '/limits' : '');
    const result = await callApi(row ? 'PUT' : 'POST', path, {
      answer: z.object({ id: z.guid() }),
      body: { ...body(), confirmed: true },
    });
    emit('saved', result.id);
  });
}
</script>
<template>
  <ModalDialog :title="deploymentTitles[edit.kind]" @close="emit('close')">
    <slot />
    <form id="deployment" class="stack" @submit.prevent="save">
      <p v-if="row">
        <b>{{ row.name }}</b> · {{ channelName(row.channel)
        }}<template v-if="target"> · {{ target.name }}</template>
      </p>
      <div v-else class="fields">
        <FormField v-slot="{ field }" label="Deployment name"
          ><input v-bind="field" v-model.trim="name" maxlength="150" required
        /></FormField>
        <p>{{ channelName(channel) }}</p>
      </div>
      <template v-if="choosing">
        <ErrorNote v-if="modelFailure" what="Model configs" :retry="retryModels">{{
          modelFailure
        }}</ErrorNote>
        <ErrorNote v-else-if="harnessFailure" what="Harness configs" :retry="retryHarnesses">{{
          harnessFailure
        }}</ErrorNote>
        <LoadingState v-else-if="!models || !harnesses" />
        <PairFields v-else v-model="pair" :models :harnesses />
        <p v-if="unchanged" class="muted">Choose a different model or harness version.</p>
      </template>
      <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
      <template v-else-if="preview">
        <p class="muted">{{ madeOfVersion(preview) }}</p>
        <AppNote v-for="warning in preview.warnings" :key="warning" tone="warn"
          >{{ warning
          }}<template v-if="warning === 'Not evaluated'"
            >. No experiment has scored these exact settings. Deployment is still
            available.</template
          ></AppNote
        >
        <details>
          <summary>Model and harness settings</summary>
          <ConfigSummary
            :project-id
            :settings="preview.settings"
            :harness="preview.harnessSettings"
          />
        </details>
      </template>
      <CheckField
        v-if="!row"
        v-model="enabled"
        label="Enable deployment"
        hint="Leave disabled to set limits before accepting requests."
      />
      <template v-if="edit.kind === 'Edit limits'">
        <div class="fields">
          <FormField v-slot="{ field }" label="Calls per minute"
            ><input v-bind="field" v-model.number="calls" type="number" required min="1"
          /></FormField>
          <FormField v-slot="{ field }" label="Daily spend, $"
            ><input v-bind="field" v-model.number="spend" type="number" required min="0" step="any"
          /></FormField>
        </div>
        <p class="muted">Daily spend resets at midnight UTC. The project budget still applies.</p>
      </template>
      <p v-else-if="edit.kind === 'Disable deployment'">
        New messages will stop immediately. History and both versions will be kept.
      </p>
      <p v-else-if="edit.kind === 'Enable deployment'">
        New messages will use these versions and the recorded limits.
      </p>
      <p v-else-if="row">
        {{
          row.enabled
            ? 'Only this deployment will switch to the selected versions.'
            : 'This deployment will stay disabled.'
        }}
        Limits will stay the same.
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button class="button primary" type="submit" form="deployment" :disabled="busy || blocked">
        Confirm
      </button>
      <button class="button" type="button" :disabled="busy" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
