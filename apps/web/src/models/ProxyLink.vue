<script setup lang="ts">
import {
  type ProxyAnswer,
  proxyAnswer,
  proxyTestAnswer,
  type ProxyTestAnswer,
} from '@goblet/api/models';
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
const limits = ref<ProxyAnswer['limits']>({});
const fields = [
  {
    name: 'timeoutSeconds',
    label: 'Proxy timeout (seconds)',
    min: 0.001,
    max: 2_000_000,
    step: 'any',
  },
  { name: 'concurrency', label: 'Concurrent requests', min: 1, step: 1 },
  { name: 'retries', label: 'Retries', min: 0, step: 1 },
  {
    name: 'retryWaitSeconds',
    label: 'Initial retry delay (seconds)',
    min: 0.001,
    max: 30,
    step: 'any',
  },
  {
    name: 'rateLimitWaitSeconds',
    label: 'Rate limit wait (seconds)',
    min: 0.001,
    max: 2_000_000,
    step: 'any',
  },
] as const;
function update(name: keyof ProxyAnswer['limits'], event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  limits.value[name] = event.target.value === '' ? undefined : event.target.valueAsNumber;
  confirm.value = false;
  error.value = undefined;
}
watch(
  link,
  (value) => {
    if (!value) return;
    address.value = value.address ?? '';
    limits.value = { ...value.limits };
  },
  { immediate: true },
);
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
        body: { ...body, limits: limits.value, confirmed: confirm.value },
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
            (address === link.address
              ? 'Leave empty to keep the current connection.'
              : 'Enter the key for this address.') + ' Saved keys are never displayed.'
          "
          ><input
            v-bind="field"
            v-model="key"
            type="password"
            autocomplete="new-password"
            :disabled="pending"
        /></FormField>
        <fieldset class="stack">
          <legend>Request limits</legend>
          <p class="muted">
            Leave fields empty to use the defaults shown. Concurrency is shared across models. A
            model config can override the timeout for a silent request.
          </p>
          <div class="fields">
            <FormField
              v-for="item in fields"
              :key="item.name"
              v-slot="{ field }"
              :label="item.label"
            >
              <input
                v-bind="field"
                type="number"
                :min="item.min"
                :max="'max' in item ? item.max : undefined"
                :step="item.step"
                :placeholder="String(link.defaults[item.name])"
                :value="limits[item.name]"
                :disabled="pending"
                @input="update(item.name, $event)"
              />
            </FormField>
          </div>
          <p class="muted">Retries and rate limit waits apply to harness calls.</p>
        </fieldset>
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
