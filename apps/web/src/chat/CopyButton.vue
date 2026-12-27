<script setup lang="ts">
import { ref, watch } from 'vue';
const props = defineProps<{ text: string; label?: string }>();
const status = ref('');
watch(
  () => props.text,
  () => (status.value = ''),
);
async function copy() {
  try {
    await navigator.clipboard.writeText(props.text);
    status.value = 'Copied';
  } catch {
    status.value = 'Select the text and copy it manually.';
  }
}
</script>
<template>
  <button class="button" type="button" @click="copy">{{ label ?? 'Copy' }}</button>
  <span role="status">{{ status }}</span>
</template>
