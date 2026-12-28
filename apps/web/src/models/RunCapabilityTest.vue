<script setup lang="ts">
import {
  capabilityEstimateSchema,
  capabilityTestSchema,
  capabilityTestsSchema,
} from '@goblet/api/models';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed, ref } from 'vue';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { counted } from '../ui/words';

/** The button that tests a model entry with a few small calls, once a project is chosen to pay. */
const props = defineProps<{ path: string; dirty: boolean }>();
const projectId = defineModel<string | undefined>({ required: true });
const session = useSession();
const {
  data: estimate,
  failure: noEstimate,
  retry,
} = useAnswer(() => props.path + '/estimate', capabilityEstimateSchema);
const { readAgain } = useAnswer(() => props.path, capabilityTestsSchema);
const { run, busy, failure } = useAction();
const open = ref(false);
const price = computed(() => {
  const cost = estimate.value?.costUsd;
  return cost == null ? 'cost unknown' : sayUsd(cost);
});

function start() {
  return run(async () => {
    await callApi('POST', props.path, {
      answer: capabilityTestSchema,
      body: { projectId: projectId.value },
      limitMs: 270000,
    });
    await readAgain();
    open.value = false;
  });
}
function close() {
  open.value = false;
  failure.value = undefined;
}
</script>

<template>
  <button type="button" class="button" :disabled="!estimate && !noEstimate" @click="open = true">
    {{ estimate ? `Run ${counted(estimate.calls, 'test call')} (${price})` : 'Run test calls' }}
  </button>
  <ModalDialog v-if="open" v-slot="{ close: dismiss }" title="Capability test" @close="close">
    <form class="stack" @submit.prevent="start">
      <p>
        A few small calls check what the entry says about tool calls and thinking effort. Nothing in
        the entry changes until you approve a correction.
      </p>
      <p v-if="dirty" class="muted">The saved version is tested, not your edits.</p>
      <FormField v-slot="{ field }" label="Project charged for the test">
        <select v-bind="field" v-model="projectId" required :disabled="busy">
          <option v-for="p in session?.projects.filter((p) => !p.demo)" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </FormField>
      <ErrorNote v-if="noEstimate" what="The cost" :retry>{{ noEstimate }}</ErrorNote>
      <LoadingState v-if="busy">Waiting for the model. This can take a few minutes.</LoadingState>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="busy || !projectId || !estimate">Run test</button>
        <button type="button" class="button" :disabled="busy" @click="dismiss">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>
