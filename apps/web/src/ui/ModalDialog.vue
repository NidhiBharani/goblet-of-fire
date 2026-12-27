<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue';
defineProps<{ labelledBy: string }>();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
onMounted(() => dialog.value?.showModal());
function close(): void {
  dialog.value?.close();
}
</script>
<template>
  <dialog ref="dialog" :aria-labelledby="labelledBy" @close="emit('close')">
    <slot :close />
  </dialog>
</template>
<style scoped>
dialog {
  width: min(620px, calc(100vw - 32px));
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  background: var(--surface);
}

dialog::backdrop {
  background: rgb(20 22 31 / 45%);
}
</style>
