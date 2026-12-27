<script setup lang="ts">
import { ref, watch } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import ModalDialog from '../ui/ModalDialog.vue';
import { publication } from './answers';

const props = defineProps<{
  root: string;
  agentId: string;
  target: { chatId: string } | { configVersionId: string };
  restore?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  published: [id: string, notice: string];
  /** Why the last attempt failed, or nothing once another begins. The page shows it. */
  failed: [reason: string | undefined];
}>();
const { busy, failure, run } = useAction();
watch(failure, (reason) => {
  emit('failed', reason);
});
const omitted = ref<string[]>();
function publish(confirmed = false) {
  return run(async () => {
    omitted.value = undefined;
    try {
      const result = await callApi(
        'POST',
        props.root + '/agents/' + props.agentId + '/live-config',
        { body: { ...props.target, confirmed }, answer: publication },
      );
      const name = result.config.name + ' v' + String(result.config.version);
      emit('published', result.configVersionId, name + ' is live in chat and API.');
    } catch (error) {
      if (error instanceof Refusal && error.omitted) {
        omitted.value = error.omitted;
        return;
      }
      throw error;
    }
  });
}
</script>
<template>
  <button class="button" type="button" :disabled="busy || disabled" @click="publish()">
    {{ restore ? 'Restore' : 'Make live' }}
  </button>
  <ModalDialog
    v-if="omitted"
    :title="restore ? 'Restore config' : 'Make config live'"
    @close="omitted = undefined"
  >
    <p>
      The harness will leave out {{ omitted.join(', ') }} of the behaviour profile. This change
      applies to both chat and API.
    </p>
    <template #actions="{ close }">
      <button class="button primary" @click="publish(true)">Confirm and make live</button>
      <button class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
