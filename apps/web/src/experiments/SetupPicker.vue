<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { setupsSchema } from '@goblet/api/experiment-options';
import { computed, onMounted } from 'vue';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
const props = defineProps<{ projectId: string }>();
const selected = defineModel<string>({ required: true });
onMounted(() => {
  selected.value = '';
});
const {
  data: setups,
  failure,
  retry,
} = useAnswer(() => '/projects/' + props.projectId + '/saved-setups', setupsSchema);
const current = computed(() => setups.value?.find((s) => s.id === selected.value));
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <FormField
    v-if="setups?.length"
    v-slot="{ field }"
    label="Saved setup"
    hint="A saved setup fills in everything but the hypothesis."
  >
    <select v-bind="field" v-model="selected">
      <option value="">None, project defaults</option>
      <option v-for="s in setups" :key="s.id" :value="s.id">{{ s.name }}</option>
    </select>
  </FormField>
  <ItemActions
    v-if="current"
    :id="current.id"
    kind="saved_setup"
    :name="current.name"
    :owner-id="current.ownerId"
    :project-id
    list
    @removed="selected = ''"
  />
</template>
