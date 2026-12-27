<script setup lang="ts">
import { ref } from 'vue';
import { setupSchema } from '@goblet/api/experiment-options';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';

/** Keeps the saved plan under a name, to start later experiments from. The slot is a button beside. */
const props = defineProps<{ projectId: string; experimentId: string; disabled: boolean }>();
const name = ref('');
const { busy, failure, notice, run } = useAction();
function save() {
  return run(async () => {
    const setup = await callApi('POST', '/projects/' + props.projectId + '/saved-setups', {
      body: { name: name.value, experimentId: props.experimentId },
      answer: setupSchema,
    });
    name.value = '';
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
    <form @submit.prevent="save">
      <FormField label="Setup name" :hint="disabled ? 'Save the draft first.' : undefined">
        <template #default="{ field }">
          <input v-bind="field" v-model.trim="name" maxlength="120" required autocomplete="off" />
        </template>
        <template #action>
          <button class="button" :disabled="disabled || busy || !name">Save setup</button>
          <slot />
        </template>
      </FormField>
    </form>
    <ActionNote :failure :notice />
  </AppCard>
</template>
