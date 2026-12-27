<script setup lang="ts">
import type { ExperimentState } from '@goblet/api/experiment';
import { Pause, Play } from '@lucide/vue';
import { ref } from 'vue';
import ModalDialog from '../ui/ModalDialog.vue';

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
      <Pause :size="14" aria-hidden="true" /> Pause
    </button>
    <button
      v-else-if="!atCap"
      class="button primary"
      type="button"
      :disabled="busy"
      @click="emit('control', 'resume')"
    >
      <Play :size="14" aria-hidden="true" /> Resume
    </button>
    <ModalDialog v-if="confirming" title="Cancel run" @close="confirming = false">
      <p>
        This stops the experiment for good. Trials without a result are cancelled, and the ones that
        are going end now. Finished trials can still be read, but there is no verdict.
      </p>
      <template #actions="{ close }">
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
      </template>
    </ModalDialog>
  </div>
</template>

<style scoped>
.danger {
  color: var(--bad);
}
</style>
