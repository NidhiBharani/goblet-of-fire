<script setup lang="ts">
import { proxyAnswer, proxyTestAnswer, type ProxyTestAnswer } from '@goblet/api/models';
import { ref, watch } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';

const emit = defineEmits<{ close: [] }>();
const { data: link, failure, readAgain, retry } = useAnswer(() => '/proxy-link', proxyAnswer);
const { busy: pending, failure: error, run } = useAction();
const address = ref<string>();
const key = ref('');
const result = ref<ProxyTestAnswer>();
const confirm = ref(false);
watch(
  link,
  (value) => {
    address.value ??= value?.address ?? '';
  },
  { immediate: false },
);
if (link.value) address.value = link.value.address ?? '';
watch([address, key], () => {
  result.value = undefined;
  confirm.value = false;
  error.value = undefined;
});
function submit(test: boolean) {
  return run(async () => {
    const body = { address: address.value, ...(key.value ? { key: key.value } : {}) };
    if (test) {
      result.value = await callApi('POST', '/proxy-link/test', {
        answer: proxyTestAnswer,
        body,
        limitMs: 15000,
      });
      return;
    }
    try {
      await callApi('PUT', '/proxy-link', {
        answer: proxyAnswer,
        body: { ...body, confirmed: confirm.value },
      });
      key.value = '';
      await readAgain();
      emit('close');
    } catch (e) {
      if (e instanceof Refusal && e.status === 409) confirm.value = true;
      throw e;
    }
  });
}
</script>
<template>
  <ModalDialog v-slot="{ close }" title="Proxy link" @close="emit('close')">
    <form class="stack" @submit.prevent="submit(false)">
      <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
      <LoadingState v-else-if="!link" />
      <template v-else>
        <FormField v-slot="{ field }" label="Proxy address"
          ><input
            v-bind="field"
            v-model.trim="address"
            class="mono"
            spellcheck="false"
            :disabled="pending"
            required
        /></FormField>
        <FormField
          v-slot="{ field }"
          label="Proxy key"
          :hint="
            (link.keySet && address === link.address
              ? 'Leave empty to keep the current key.'
              : 'Enter the key for this address.') + ' Saved keys are never displayed.'
          "
          ><input
            v-bind="field"
            v-model="key"
            type="password"
            autocomplete="new-password"
            :disabled="pending"
        /></FormField>
        <AppNote v-if="result?.result === 'ok'" tone="good" announce
          >{{ result.message }} {{ result.modelCount }}
          {{ result.modelCount === 1 ? 'model' : 'models' }}.</AppNote
        >
        <ErrorNote v-else-if="result">{{ result.message }}</ErrorNote>
        <ErrorNote v-if="error">{{ error }}</ErrorNote>
        <div class="page-actions">
          <button class="button primary" :disabled="pending">
            {{ confirm ? 'Confirm change' : 'Save link' }}
          </button>
          <button class="button" type="button" :disabled="pending" @click="submit(true)">
            Test link
          </button>
          <button type="button" class="button" @click="close">Cancel</button>
        </div>
      </template>
    </form>
  </ModalDialog>
</template>
