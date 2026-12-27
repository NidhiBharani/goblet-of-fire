<script setup lang="ts">
import { setupsSchema } from '@goblet/api/experiment-options';
import { onMounted } from 'vue';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string }>();
const selected = defineModel<string>({ required: true });
onMounted(() => {
  selected.value = '';
});
const { data: setups, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/saved-setups',
  setupsSchema,
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <label v-if="setups?.length" class="muted"
    >Saved setup
    <select v-model="selected">
      <option value="">Project defaults</option>
      <option v-for="s in setups" :key="s.id" :value="s.id">{{ s.name }}</option>
    </select></label
  >
</template>
