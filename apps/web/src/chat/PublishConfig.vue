<script setup lang="ts">
import { ref } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import ModalDialog from '../ui/ModalDialog.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { publication } from './answers';

const props = defineProps<{
  root: string;
  agentId: string;
  target: { chatId: string } | { configVersionId: string };
  restore?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ published: [id: string] }>();
const { busy, failure, run, notice } = useAction();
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
      emit('published', result.configVersionId);
      return (
        result.config.name + ' v' + String(result.config.version) + ' is live in chat and API.'
      );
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
  <div class="stack">
    <button
      class="button"
      :class="{ primary: !restore }"
      :disabled="busy || disabled"
      @click="publish()"
    >
      {{ restore ? 'Restore' : 'Make live' }}
    </button>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <p v-if="notice" role="status">{{ notice }}</p>
    <ModalDialog v-if="omitted" labelled-by="confirm-live" @close="omitted = undefined">
      <div class="stack">
        <h2 id="confirm-live">Behaviour profile</h2>
        <p>
          The harness will leave out {{ omitted.join(', ') }}. This change applies to both chat and
          API.
        </p>
        <div class="page-actions">
          <button class="button" @click="omitted = undefined">Cancel</button
          ><button class="button primary" @click="publish(true)">Confirm and make live</button>
        </div>
      </div>
    </ModalDialog>
  </div>
</template>
