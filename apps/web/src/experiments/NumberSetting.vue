<script setup lang="ts">
import { computed } from 'vue';

/** A number that is typed. Left empty it is the model's default, where the setting has one. */
const props = defineProps<{ hasDefault?: boolean }>();
const setting = defineModel<number | null>({ required: true });

const typed = computed<number | ''>({
  get: () => (setting.value === null || Number.isNaN(setting.value) ? '' : setting.value),
  // A number that must be there and is not is not a number, which no one accepts.
  set: (value) => (setting.value = value === '' ? (props.hasDefault ? null : NaN) : value),
});
</script>

<template>
  <input
    v-model.number="typed"
    class="input"
    type="number"
    :required="!hasDefault"
    :placeholder="hasDefault ? 'Model default' : undefined"
  />
</template>

<style scoped>
.input {
  width: 100%;
}
</style>
