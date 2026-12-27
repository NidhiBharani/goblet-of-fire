<script setup lang="ts">
import { ref } from 'vue';
import { setupSchema } from '@goblet/api/experiment-options';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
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
      Everyone who can run experiments in this project can reuse the saved plan without its
      hypothesis.
    </p>
    <form class="page-actions" @submit.prevent="save">
      <FormField label="Setup name" v-slot="{ field }"
        ><input v-bind="field" v-model.trim="name" maxlength="120" required
      /></FormField>
      <button class="button" :disabled="disabled || busy || !name">Save setup</button>
      <span v-if="disabled" class="muted">Save draft first.</span>
    </form>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
  </AppCard>
</template>
