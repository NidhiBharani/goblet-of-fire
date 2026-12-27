<script setup lang="ts">
import ModalDialog from '../ui/ModalDialog.vue';
import type { ExperimentState } from '@goblet/api/experiment';
import { ref } from 'vue';

/** Pauses, resumes and cancels a run. For someone who may, while the experiment is not over. */
defineProps<{ state: ExperimentState; busy: boolean; atCap: boolean }>();
const emit = defineEmits<{ control: [name: 'pause' | 'resume' | 'cancel'] }>();
const confirming = ref(false);
</script>

<template>
  <div class="page-actions">
    <button class="button" type="button" :disabled="busy" @click="confirming = true">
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
      v-else-if="!atCap"
      class="button primary"
      type="button"
      :disabled="busy"
      @click="emit('control', 'resume')"
    >
      Resume
    </button>
    <ModalDialog
      v-if="confirming"
      v-slot="{ close }"
      class="confirmation"
      labelled-by="cancel-run"
      @close="confirming = false"
    >
      <div class="stack">
        <h2 id="cancel-run">Cancel run</h2>
        <p>
          This stops the experiment for good. Trials without a result are cancelled, and the ones
          that are going end now. Finished trials can still be read, but there is no verdict.
        </p>
        <div class="page-actions">
          <button class="button" type="button" @click="close()">Go back</button>
          <button
            class="button danger"
            type="button"
            @click="
              close();
              emit('control', 'cancel');
            "
          >
            Cancel for good
          </button>
        </div>
      </div>
    </ModalDialog>
  </div>
</template>

<style scoped>
.confirmation {
  max-width: 420px;
}
.danger {
  color: var(--bad);
}
</style>
