<script setup lang="ts">
import { Upload } from '@lucide/vue';

/** A button that opens the file chooser. It hands over the files, and can be used again for the same ones. */
defineOptions({ inheritAttrs: false });
defineProps<{ label: string; disabled?: boolean }>();
const emit = defineEmits<{ choose: [files: File[]] }>();

function choose({ target }: Event): void {
  if (!(target instanceof HTMLInputElement) || !target.files?.length) return;
  const files = Array.from(target.files);
  target.value = '';
  emit('choose', files);
}
</script>

<template>
  <label class="button" :class="{ disabled }">
    <Upload :size="14" aria-hidden="true" />
    {{ label }}
    <input class="hidden-text" type="file" :disabled="disabled" v-bind="$attrs" @change="choose" />
  </label>
</template>

<style scoped>
.button {
  position: relative;
}

.button:has(:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.disabled {
  color: var(--disabled);
  background: var(--track);
  border-color: var(--border);
  cursor: not-allowed;
}
</style>
