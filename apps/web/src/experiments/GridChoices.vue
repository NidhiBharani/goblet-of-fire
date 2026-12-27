<script setup lang="ts">
import CheckOption from '../ui/CheckOption.vue';

/** One part of a grid: every value ticked is tried with every other part. */
defineProps<{ name: string; options: { value: string; name: string }[]; disabled: boolean }>();
const chosen = defineModel<string[]>({ required: true });
</script>

<template>
  <div class="field" role="group" :aria-label="name">
    <span class="label">{{ name }}</span>
    <p v-if="!options.length">None can be used now.</p>
    <div class="options">
      <CheckOption
        v-for="option in options"
        :key="option.value"
        v-model="chosen"
        :name="option.name"
        :value="option.value"
        :disabled="disabled"
      />
    </div>
  </div>
</template>

<style scoped>
.options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
