<script setup lang="ts">
import { ref, watch } from 'vue';
import FormField from '../ui/FormField.vue';

/** One number of a run that can change while it goes on, sent by itself. */
const props = defineProps<{
  label: string;
  hint?: string;
  /** What the field starts with. Left out for a value that is asked for anew. */
  saved?: number;
  min: number;
  step: number | 'any';
  busy: boolean;
}>();
const emit = defineEmits<{ change: [value: number] }>();
const typed = ref(props.saved);
watch(
  () => [props.saved, props.min],
  () => (typed.value = props.saved),
);
function send() {
  if (typeof typed.value === 'number') emit('change', typed.value);
}
</script>

<template>
  <form :aria-label="label" @submit.prevent="send">
    <FormField v-slot="{ field }" :label="label" :hint="hint">
      <div class="line">
        <input
          v-bind="field"
          v-model.number="typed"
          type="number"
          required
          :min="min"
          :step="step"
        />
        <button class="button" type="submit" :disabled="busy">Update</button>
      </div>
    </FormField>
  </form>
</template>

<style scoped>
.line {
  display: flex;
  gap: 8px;
}

input {
  flex: 1;
  min-width: 0;
}
</style>
