<script setup lang="ts">
import { savedConfigsSchema, type SavedConfigs } from '@goblet/api/results';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppNote from '../ui/AppNote.vue';
import CheckField from '../ui/CheckField.vue';
import FormField from '../ui/FormField.vue';
import ActionNote from '../ui/ActionNote.vue';
import { configVersionName } from '../ui/words';

const props = defineProps<{ projectId: string; address: string; configVersionId: string }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const cache = useQueryClient();
const editing = ref(false);
const model = ref(false);
const harness = ref(false);
const modelName = ref('');
const harnessName = ref('');
const reason = ref('');
const saved = ref<SavedConfigs>();
const ready = computed(
  () =>
    (model.value || harness.value) &&
    (!model.value || modelName.value) &&
    (!harness.value || harnessName.value) &&
    reason.value,
);
const { busy, run, failure } = useAction();
function save() {
  if (!ready.value) return;
  return run(async () => {
    saved.value = await callApi('POST', props.address + '/results/save-configs', {
      body: {
        configVersionId: props.configVersionId,
        reason: reason.value,
        ...(model.value && { modelName: modelName.value }),
        ...(harness.value && { harnessName: harnessName.value }),
      },
      answer: savedConfigsSchema,
    });
    for (const kind of ['model', 'harness'] as const) {
      if (!saved.value[kind]) continue;
      for (const suffix of ['-configs', '-config-versions']) {
        void cache.invalidateQueries({ queryKey: ['answer', root + '/' + kind + suffix] });
      }
    }
  });
}
</script>
<template>
  <AppNote v-if="saved" tone="good" announce>
    Saved to the library.
    <RouterLink
      v-if="saved.model"
      class="link"
      :to="root + '/model-configs/' + saved.model.configId + '/' + saved.model.versionId"
      >{{ configVersionName(saved.model) }}</RouterLink
    >
    <RouterLink
      v-if="saved.harness"
      class="link"
      :to="root + '/harness-configs/' + saved.harness.configId + '/' + saved.harness.versionId"
      >{{ configVersionName(saved.harness) }}</RouterLink
    >
    <template v-if="saved.model && saved.harness && holds(session, 'chat.use', projectId)" #actions>
      <RouterLink
        class="link"
        :to="{
          path: root + '/playground',
          query: {
            modelConfigVersionId: saved.model.versionId,
            harnessConfigVersionId: saved.harness.versionId,
          },
        }"
        >Open in Playground</RouterLink
      >
    </template>
  </AppNote>
  <button v-else-if="!editing" type="button" class="button" @click="editing = true">
    Save evaluated settings
  </button>
  <form v-else class="stack" @submit.prevent="save">
    <p>Save the settings that ran as new configs. The source versions stay unchanged.</p>
    <CheckField v-model="model" label="Save model config" :disabled="busy" />
    <FormField v-if="model" v-slot="{ field }" label="Model config name">
      <input v-bind="field" v-model.trim="modelName" :disabled="busy" required />
    </FormField>
    <CheckField v-model="harness" label="Save harness config" :disabled="busy" />
    <FormField v-if="harness" v-slot="{ field }" label="Harness config name">
      <input v-bind="field" v-model.trim="harnessName" :disabled="busy" required />
    </FormField>
    <FormField v-slot="{ field }" label="Reason">
      <input v-bind="field" v-model.trim="reason" :disabled="busy" maxlength="500" required />
    </FormField>
    <ActionNote :failure />
    <div class="page-actions">
      <button class="button primary" :disabled="busy || !ready">Save to library</button>
      <button type="button" class="button" :disabled="busy" @click="editing = false">Cancel</button>
    </div>
  </form>
</template>
