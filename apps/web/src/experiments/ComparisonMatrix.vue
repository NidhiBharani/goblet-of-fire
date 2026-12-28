<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Matrix, MatrixAnswer, MatrixRequest } from '@goblet/api/matrix';
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import { showCost } from '../trials/trace-figures';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { counted } from '../ui/words';
import MatrixChoices from './MatrixChoices.vue';
import MatrixSelection from './MatrixSelection.vue';
import { matrixRequest, submitMatrix, useMatrixLibrary } from './matrix';

const props = defineProps<{
  projectId: string;
  experimentId: string;
  plan: Plan;
  refresh: () => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();
const { busy, run, failure } = useAction();
const { library, models, harnesses } = useMatrixLibrary(props.projectId);
const preview = ref<MatrixAnswer>();
const editing = ref(true);
const recovery = ref(0);
const current = computed(() => {
  const matrix: Matrix | undefined = preview.value?.matrix ?? props.plan.matrix;
  return matrix ? matrixRequest(matrix) : undefined;
});
function show(body: MatrixRequest) {
  return run(async () => {
    try {
      preview.value = await submitMatrix(props.projectId, props.experimentId, body);
    } catch (error) {
      // Restore native checkbox and select states after a refused change.
      recovery.value++;
      throw error;
    }
    editing.value = false;
  });
}
function apply() {
  const request = current.value;
  if (!request) return;
  if (
    props.plan.matrix &&
    JSON.stringify(matrixRequest(props.plan.matrix)) === JSON.stringify(request)
  ) {
    emit('close');
    return;
  }
  return run(async () => {
    await submitMatrix(props.projectId, props.experimentId, request, true);
    await props.refresh();
    emit('close');
  });
}
</script>
<template>
  <ModalDialog class="matrix" title="Comparison matrix" @close="emit('close')">
    <fieldset class="stack" :disabled="busy">
      <ErrorNote v-if="models.failure.value" what="Model configs" :retry="models.retry.value">{{
        models.failure.value
      }}</ErrorNote>
      <ErrorNote
        v-if="harnesses.failure.value"
        what="Harness configs"
        :retry="harnesses.retry.value"
        >{{ harnesses.failure.value }}</ErrorNote
      >
      <LoadingState v-if="!library && !models.failure.value && !harnesses.failure.value" />
      <MatrixChoices
        v-if="library"
        v-show="editing"
        :project-id
        :library
        :current
        @preview="show"
      />
      <template v-if="preview && !editing">
        <div class="toolbar">
          <button type="button" class="button" @click="editing = true">Edit choices</button>
          <b
            >{{ counted(preview.runs, 'distinct run') }} · {{ counted(preview.trials, 'trial') }} ·
            {{ counted(preview.plannedComparisons, 'planned comparison') }}</b
          >
          <span
            >Estimated cost
            {{
              preview.estimate.costUsd === null ? 'unknown' : showCost(preview.estimate.costUsd)
            }}</span
          >
        </div>
        <MatrixSelection :key="recovery" :project-id :preview @change="show" />
        <p v-if="preview.runs < 2" class="muted">
          Choose at least two distinct runs before locking the plan.
        </p>
        <p v-if="plannedComparisons(plan)" class="muted">
          Applying replaces the selected configs and comparisons in this draft.
        </p>
      </template>
    </fieldset>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <button
      v-if="failure && editing && current"
      type="button"
      class="button"
      @click="
        show({
          modelConfigVersionIds: current.modelConfigVersionIds,
          harnessConfigVersionIds: current.harnessConfigVersionIds,
          settings: current.settings,
        })
      "
    >
      Review all original combinations
    </button>
    <template #actions>
      <span v-if="busy" role="status">Checking combinations…</span>
      <button
        v-if="preview && !editing"
        type="button"
        class="button primary"
        :disabled="busy || !preview.runs"
        @click="apply"
      >
        Apply matrix
      </button>
      <button type="button" class="button" :disabled="busy" @click="emit('close')">Cancel</button>
    </template>
  </ModalDialog>
</template>
<style scoped>
.matrix {
  width: min(1000px, calc(100vw - 32px));
}
fieldset {
  border: 0;
  min-width: 0;
  margin: 0;
  padding: 0;
}
</style>
