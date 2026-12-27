<script setup lang="ts">
import type { Page } from '@goblet/api/email';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { ref } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import ShareDelivery from './ShareDelivery.vue';

const props = defineProps<{
  projectId: string;
  type: Page['type'];
  id: string;
  rescore?: boolean;
  version?: number;
}>();
const session = useSession();
const { choice } = useAwaitingDiagnosis();
const recipients = z.array(z.object({ id: z.guid(), name: z.string(), email: z.string() }));
const people = ref<z.infer<typeof recipients>>([]);
const toAccountId = ref(''),
  message = ref(''),
  sent = ref('');
const open = ref(false);
const { busy, run, failure } = useAction();
const base = () => '/projects/' + props.projectId;
function show() {
  open.value = true;
  sent.value = '';
  people.value = [];
  toAccountId.value = '';
  message.value = props.rescore ? 'Please rescore the saved replies using this task version.' : '';
  return run(async () => {
    const query = new URLSearchParams({ type: props.type, id: props.id });
    if (props.rescore) query.set('role', 'engineer');
    people.value = await callApi('GET', base() + '/share-recipients?' + query.toString(), {
      answer: recipients,
    });
  });
}
function send() {
  return run(async () => {
    const body = {
      type: props.type,
      id: props.id,
      toAccountId: toAccountId.value,
      message: message.value,
      ...(props.version ? { version: props.version, 'awaiting-diagnosis': choice.value } : {}),
    };
    const result = await callApi('POST', base() + '/shares', {
      body,
      answer: z.object({ id: z.guid() }),
    });
    sent.value = result.id;
  });
}
</script>
<template>
  <button
    v-if="holds(session, 'email.send', projectId)"
    class="button"
    :disabled="busy"
    @click="show"
  >
    {{ rescore ? 'Request rescoring' : 'Share' }}
  </button>
  <ModalDialog
    v-if="open"
    :title="rescore ? 'Request rescoring from an Engineer' : `Share ${type} by email`"
    @close="open = false"
  >
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <ShareDelivery v-if="sent" :path="base() + '/shares/' + sent" />
    <form v-else id="share" class="stack" @submit.prevent="send">
      <FormField v-slot="{ field }" label="Recipient">
        <select v-bind="field" v-model="toAccountId" required>
          <option value="">
            {{ rescore ? 'Choose an Engineer' : 'Choose someone with access' }}
          </option>
          <option v-for="person in people" :key="person.id" :value="person.id">
            {{ person.name }}, {{ person.email }}
          </option>
        </select>
      </FormField>
      <FormField
        v-slot="{ field }"
        label="Message"
        hint="Only the message and a link are sent. Opening the page requires access."
      >
        <textarea v-bind="field" v-model="message" maxlength="500" rows="4" />
      </FormField>
    </form>
    <template #actions="{ close }">
      <button v-if="!sent" class="button primary" form="share" :disabled="busy || !toAccountId">
        Send email
      </button>
      <button class="button" type="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>
