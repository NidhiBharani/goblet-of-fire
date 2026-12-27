<script setup lang="ts">
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

/** The link of an invitation that was just sent. It is not shown again. */
const props = defineProps<{ email: string; link: string }>();
const emit = defineEmits<{ close: [] }>();
const { run, notice } = useAction();
function copy() {
  return run(async () => {
    try {
      await navigator.clipboard.writeText(props.link);
      return 'Link copied.';
    } catch {
      return 'Select the invitation link and copy it manually.';
    }
  });
}
</script>

<template>
  <ModalDialog title="Invitation queued" @close="emit('close')">
    <p>The platform emails {{ email }}. The link can also be shared by hand, and works once.</p>
    <FormField v-slot="{ field }" label="Invitation link" hint="This link is not shown again.">
      <input v-bind="field" class="mono" readonly :value="link" />
    </FormField>
    <ActionNote :notice="notice" />
    <template #actions="{ close }">
      <button class="button primary" type="button" @click="copy">Copy link</button>
      <button class="button" type="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>
