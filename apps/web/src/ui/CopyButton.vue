<script setup lang="ts">
import { Check } from '@lucide/vue';
import { ref, watch } from 'vue';

/** Copies `text`. The button itself says that it did, or a line beside it says why it could not. */
const props = withDefaults(defineProps<{ text: string; label?: string }>(), { label: 'Copy' });
const result = ref<'copied' | 'refused'>();
watch(
  () => props.text,
  () => (result.value = undefined),
);
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.text);
    result.value = 'copied';
  } catch {
    result.value = 'refused';
  }
}
</script>

<template>
  <span class="copy">
    <button class="button" type="button" @click="copy">
      <Check v-if="result === 'copied'" :size="13" aria-hidden="true" />{{
        result === 'copied' ? 'Copied' : label
      }}
    </button>
    <span role="status" :class="result === 'refused' ? 'refused' : 'hidden-text'">{{
      result === 'copied'
        ? 'Copied'
        : result === 'refused'
          ? 'Select the text and copy it manually.'
          : ''
    }}</span>
  </span>
</template>

<style scoped>
.copy {
  position: relative;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
}

.refused {
  margin-left: 10px;
}
</style>
