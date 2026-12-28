<script setup lang="ts">
import { ref } from 'vue';
import { setupSchema } from '@goblet/api/experiment-options';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import CheckField from '../ui/CheckField.vue';
import FormField from '../ui/FormField.vue';

/** Keeps the saved plan under a name, to start later experiments from. */
const props = defineProps<{
  projectId: string;
  experimentId: string;
  disabled: boolean;
  matrix: boolean;
}>();
const name = ref('');
const share = ref(false);
const { busy, failure, notice, run } = useAction();
function save() {
  return run(async () => {
    if (props.matrix && !share.value) return;
    const setup = await callApi('POST', '/projects/' + props.projectId + '/saved-setups', {
      body: {
        name: name.value,
        experimentId: props.experimentId,
        ...(props.matrix && { includeMatrix: share.value }),
      },
      answer: setupSchema,
    });
    name.value = '';
    share.value = false;
    return 'Setup saved · ' + setup.name;
  });
}
</script>

<template>
  <AppCard title="Saved setup">
    <p class="muted">
      Keeps the saved plan without its hypothesis. Everyone who can run experiments in this project
      can start one from it.
    </p>
    <form class="stack" @submit.prevent="save">
      <CheckField
        v-if="matrix"
        v-model="share"
        label="Share matrix settings and overrides"
        hint="Project runners can reuse every choice, including instructions and settings for combinations left out. Copy the experiment to keep these out of shared setups."
      />
      <FormField label="Setup name" :hint="disabled ? 'Save the draft first.' : undefined">
        <template #default="{ field }">
          <input v-bind="field" v-model.trim="name" maxlength="120" required autocomplete="off" />
        </template>
        <template #action>
          <button class="button" :disabled="disabled || busy || !name || (matrix && !share)">
            Save setup
          </button>
        </template>
      </FormField>
    </form>
    <ActionNote :failure :notice />
  </AppCard>
</template>
