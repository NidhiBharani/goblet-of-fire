<script setup lang="ts">
import { proxyAnswer, proxyTestAnswer, type ProxyTestAnswer } from '@goblet/api/models';
import { ref, watch } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import ModalDialog from '../ui/ModalDialog.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { useAction } from './use-action';

const emit = defineEmits<{ close: [] }>();
const { data: link, failure, readAgain } = useAnswer(() => '/proxy-link', proxyAnswer);
const { pending, error, run } = useAction();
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
  error.value = '';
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
  <ModalDialog labelled-by="proxy-heading" @close="emit('close')">
    <form class="stack" @submit.prevent="submit(false)">
      <h2 id="proxy-heading">Proxy link</h2>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <LoadingState v-else-if="!link" />
      <template v-else>
        <div class="field">
          <label for="address">Proxy address</label
          ><input id="address" v-model.trim="address" :disabled="pending" required />
        </div>
        <div class="field">
          <label for="key">Proxy key</label
          ><input
            id="key"
            v-model="key"
            type="password"
            autocomplete="new-password"
            :disabled="pending"
          />
          <p class="muted">
            {{
              link.keySet && address === link.address
                ? 'Leave empty to keep the current key.'
                : 'Enter the key for this address.'
            }}
            Saved keys are never displayed.
          </p>
        </div>
        <p v-if="result?.result === 'ok'" role="status">
          {{ result.message }} {{ result.modelCount }} models.
        </p>
        <ErrorNote v-else-if="result">{{ result.message }}</ErrorNote>
        <ErrorNote v-if="error">{{ error }}</ErrorNote>
        <div class="page-actions">
          <button class="button" type="button" :disabled="pending" @click="submit(true)">
            Test link
          </button>
          <button class="button primary" :disabled="pending">
            {{ confirm ? 'Confirm change' : 'Save link' }}
          </button>
          <button type="button" class="button" @click="emit('close')">Cancel</button>
        </div>
      </template>
    </form>
  </ModalDialog>
</template>
