<script setup lang="ts">
import CopyButton from '../ui/CopyButton.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

/** The link of an invitation that was just sent. It is not shown again. */
defineProps<{ email: string; link: string }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <ModalDialog title="Invitation queued" @close="emit('close')">
    <p>The platform emails {{ email }}. The link can also be shared by hand, and works once.</p>
    <FormField v-slot="{ field }" label="Invitation link" hint="This link is not shown again.">
      <input v-bind="field" class="mono" readonly :value="link" />
    </FormField>
    <template #actions="{ close }">
      <CopyButton :text="link" label="Copy link" />
      <button class="button" type="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>
