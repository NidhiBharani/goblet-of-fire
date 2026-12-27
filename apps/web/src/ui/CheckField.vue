<script setup lang="ts" generic="Model extends boolean | string[]">
import { useId } from 'vue';

/** A checkbox with its label, and a line about it. Give it `value` when the model is a list. */
defineProps<{ label: string; hint?: string; value?: string; disabled?: boolean }>();
const model = defineModel<Model>({ required: true });
const id = useId();
</script>

<template>
  <div class="check">
    <input
      :id="id"
      v-model="model"
      type="checkbox"
      :value="value"
      :disabled="disabled"
      :aria-describedby="hint ? id + '-hint' : undefined"
    />
    <div>
      <label :for="id">{{ label }}</label>
      <p v-if="hint" :id="id + '-hint'" class="muted">{{ hint }}</p>
    </div>
  </div>
</template>

<style scoped>
.check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.check > div {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

input {
  margin-top: 1.5px;
}

label {
  display: block;
  font-weight: 500;
}

@media (max-width: 860px) {
  label {
    padding: 6px 0;
  }

  input {
    margin-top: 7.5px;
  }
}
</style>
