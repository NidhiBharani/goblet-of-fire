<script setup lang="ts">
import type { ExperimentState } from '@goblet/api/experiment';
import { useTemplateRef } from 'vue';

/** Pauses, resumes and cancels a run. For someone who may, while the experiment is not over. */
defineProps<{ state: ExperimentState; busy: boolean }>();
const emit = defineEmits<{ control: [name: 'pause' | 'resume' | 'cancel'] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');

function cancel(): void {
  dialog.value?.close();
  emit('control', 'cancel');
}
</script>

<template>
  <div class="page-actions">
    <button class="button" type="button" :disabled="busy" @click="dialog?.showModal()">
      Cancel run
    </button>
    <button
      v-if="state === 'running'"
      class="button primary"
      type="button"
      :disabled="busy"
      @click="emit('control', 'pause')"
    >
      Pause
    </button>
    <button
      v-else
      class="button primary"
      type="button"
      :disabled="busy"
      @click="emit('control', 'resume')"
    >
      Resume
    </button>
    <dialog ref="dialog" class="card" aria-labelledby="cancel-run">
      <div class="stack">
        <h2 id="cancel-run">Cancel run</h2>
        <p>
          This stops the experiment for good. Trials without a result are cancelled, and the ones
          that are going end now. Finished trials can still be read, but there is no verdict.
        </p>
        <div class="page-actions">
          <button class="button" type="button" @click="dialog?.close()">Go back</button>
          <button class="button danger" type="button" @click="cancel">Cancel for good</button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
dialog {
  max-width: 420px;
  color: var(--text);
}

dialog::backdrop {
  background: rgb(20 22 31 / 40%);
}

.danger {
  color: var(--bad);
}
</style>
