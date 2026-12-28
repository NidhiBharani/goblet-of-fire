<script setup lang="ts">
import { configVersionListSchema } from '@goblet/api/config';
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import SettingsList from '../configs/SettingsList.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import CheckField from '../ui/CheckField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { configVersionName, madeOfVersion } from '../ui/words';
import { type Edit, channelName, selection } from './deployments';

const props = defineProps<{ root: string; edit: Edit }>();
const emit = defineEmits<{ close: []; saved: [id: string] }>();
const { edit } = props;
const row = 'row' in edit ? edit.row : undefined;
const choosing = edit.kind === 'New deployment' || edit.kind === 'Switch version';
const route = useRoute();
const {
  data,
  failure: loadError,
  retry,
} = useAnswer(
  () => (choosing ? props.root + '/config-versions' : undefined),
  configVersionListSchema,
);
const choices = computed(() =>
  data.value?.filter(
    (v) => v.settings.profiles.mode !== 'each_agents_own' && v.versionId !== row?.configVersionId,
  ),
);
const name = ref('');
const channel = ref('chat');
const enabled = ref(false);
const versionId = ref(typeof route.query['version'] === 'string' ? route.query['version'] : '');
const version = computed(() => choices.value?.find((v) => v.versionId === versionId.value));
const target =
  edit.kind === 'Restore version' ? edit.change.version : row ? selection(row)?.version : null;
const calls = ref(row?.callsPerMinute);
const spend = ref(row?.dailySpendUsd);
const { run, busy, failure } = useAction();
function body() {
  switch (edit.kind) {
    case 'New deployment':
      return {
        name: name.value,
        channel: channel.value,
        enabled: enabled.value,
        configVersionId: versionId.value,
      };
    case 'Switch version':
      return { configVersionId: versionId.value };
    case 'Restore version':
      return { restoreChangeId: edit.change.id };
    case 'Edit limits':
      return { callsPerMinute: calls.value, dailySpendUsd: spend.value };
    case 'Enable deployment':
    case 'Disable deployment':
      return { enabled: !edit.row.enabled };
  }
}
function save() {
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
  <ModalDialog :title="edit.kind" @close="emit('close')">
    <form id="deployment" class="stack" @submit.prevent="save">
      <p v-if="row">
        <b>{{ row.name }}</b> · {{ channelName(row.channel)
        }}<template v-if="target"> · {{ configVersionName(target) }}</template>
      </p>
      <div v-else class="fields">
        <FormField v-slot="{ field }" label="Deployment name"
          ><input v-bind="field" v-model.trim="name" maxlength="150" required
        /></FormField>
        <FormField v-slot="{ field }" label="Channel"
          ><select v-bind="field" v-model="channel">
            <option value="chat">Chat</option>
            <option value="api">API</option>
          </select></FormField
        >
      </div>
      <template v-if="choosing">
        <ErrorNote v-if="loadError" what="Config versions" :retry>{{ loadError }}</ErrorNote>
        <LoadingState v-else-if="!choices" />
        <p v-else-if="!choices.length">
          Save another config version with one profile or No profile first.
        </p>
        <FormField v-else v-slot="{ field }" label="Config version">
          <select v-bind="field" v-model="versionId" required>
            <option disabled value="">Choose a saved version</option>
            <option v-for="v in choices" :key="v.versionId" :value="v.versionId">
              {{ configVersionName(v) }}
            </option>
          </select>
        </FormField>
        <template v-if="version">
          <p class="muted">{{ madeOfVersion(version) }}</p>
          <details>
            <summary>Harness and model settings</summary>
            <SettingsList :settings="version.settings" />
          </details>
        </template>
        <CheckField
          v-if="!row"
          v-model="enabled"
          label="Enable deployment"
          hint="Leave disabled to set limits before accepting requests."
        />
      </template>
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
        New messages will stop immediately. History and the selected version will be kept.
      </p>
      <p v-else-if="edit.kind === 'Enable deployment'">
        New messages will use this version and the recorded limits.
      </p>
      <p v-else-if="row">
        {{
          row.enabled
            ? 'Only this deployment will switch to the selected version.'
            : 'This deployment will stay disabled.'
        }}
        Limits will stay the same.
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button
        class="button primary"
        type="submit"
        form="deployment"
        :disabled="busy || (choosing && !version)"
      >
        Confirm
      </button>
      <button class="button" type="button" :disabled="busy" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
