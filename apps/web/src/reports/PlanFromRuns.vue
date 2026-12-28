<script setup lang="ts">
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { madeExperimentSchema } from '@goblet/api/experiment';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { savedPairOf, submitMatrix, useMatrixLibrary } from '../experiments/matrix';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';

const props = defineProps<{ projectId: string; versions: ConfigVersionAnswer[] }>();
const router = useRouter();
const session = useSession();
const name = ref('');
const { library } = useMatrixLibrary(props.projectId);
const { run, busy, failure } = useAction();
const choices = computed(() =>
  props.versions.flatMap((v) => {
    const pair = library.value && savedPairOf(v, library.value);
    return pair ? [pair] : [];
  }),
);
function create() {
  return run(async () => {
    const root = '/projects/' + props.projectId + '/experiments';
    const { id } = await callApi('POST', root, {
      body: { name: name.value },
      answer: madeExperimentSchema,
    });
    const request = {
      modelConfigVersionIds: [...new Set(choices.value.map((c) => c.modelConfigVersionId))],
      harnessConfigVersionIds: [...new Set(choices.value.map((c) => c.harnessConfigVersionId))],
    };
    const { matrix } = await submitMatrix(props.projectId, id, request);
    const selected = props.versions.map((v) => {
      const cell = matrix.cells.find((c) => c.resolved?.contentHash === v.contentHash);
      if (!cell)
        throw new Error('A saved pair is unavailable. Check the model and harness versions.');
      return cell.key;
    });
    await submitMatrix(props.projectId, id, { ...request, selected }, true);
    await router.push(root + '/' + id);
  });
}
</script>
<template>
  <form
    v-if="library && holds(session, 'experiment.run', projectId)"
    class="stack"
    @submit.prevent="create"
  >
    <p v-if="choices.length !== versions.length" class="muted">
      To plan this comparison, save the evaluated settings from each task matrix first.
    </p>
    <div v-else class="toolbar">
      <span>Baseline · {{ versions[0]?.name }}</span>
      <FormField v-slot="{ field }" label="Experiment name"
        ><input v-bind="field" v-model.trim="name" required maxlength="120"
      /></FormField>
      <button class="button primary" :disabled="busy || !name">Plan experiment</button>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </form>
</template>
