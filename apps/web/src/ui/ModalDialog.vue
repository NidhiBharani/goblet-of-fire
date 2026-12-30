<script setup lang="ts">
import { onMounted, useId, useTemplateRef } from 'vue';
defineProps<{ title: string }>();
const id = useId();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
onMounted(() => dialog.value?.showModal());
function close(): void {
  // The native close event is queued. Clear the opener's state before it can reopen.
  dialog.value?.close();
  emit('close');
}
</script>
<template>
  <dialog ref="dialog" :aria-labelledby="id" @cancel.prevent="close()">
    <h2 :id="id">{{ title }}</h2>
    <slot :close />
    <div v-if="$slots.actions" class="page-actions"><slot name="actions" :close /></div>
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

dialog[open] {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

h2 {
  font-size: 15px;
}

dialog::backdrop {
  background: var(--backdrop);
}
</style>
