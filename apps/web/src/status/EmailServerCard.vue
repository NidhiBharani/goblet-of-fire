<script setup lang="ts">
import { mailServerSchema } from '@goblet/api/email';
import { nextTick, ref, useTemplateRef, watch } from 'vue';
import { z } from 'zod';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { mailServer } from './answers';

const delivery = z.union([
  z.object({ success: z.literal(true) }),
  z.object({ success: z.literal(false), error: z.string() }),
]);
const session = useSession();
const { data, failure: loadError, readAgain } = useAnswer(() => '/mail-server', mailServer);
const draft = ref<z.infer<typeof mailServer>>();
watch(
  data,
  (value) => {
    if (value && !draft.value) draft.value = { ...value };
  },
  { immediate: true },
);
const password = ref('');
const to = ref(session.value?.account.email ?? '');
const saving = useAction();
const testing = useAction();
/** What the mail server said to a test that failed. */
const refusal = ref<string>();
function save() {
  return saving.run(async () => {
    const body = mailServerSchema.parse({ ...draft.value, password: password.value || undefined });
    draft.value = await callApi('PUT', '/mail-server', { body, answer: mailServer });
    password.value = '';
    refusal.value = undefined;
    await readAgain();
    emit('saved');
    return 'Email server saved.';
  });
}
function testMail() {
  refusal.value = undefined;
  return testing.run(async () => {
    const result = await callApi('POST', '/mail-server/test', {
      body: { to: to.value },
      answer: delivery,
      limitMs: 30000,
    });
    if (result.success) return 'Test email sent.';
    refusal.value = result.error;
  });
}

const emit = defineEmits<{ saved: [] }>();
const server = useTemplateRef<HTMLInputElement>('server');
defineExpose({
  async focus() {
    await nextTick();
    server.value?.focus();
  },
});
</script>

<template>
  <AppCard title="Email server">
    <ErrorNote v-if="loadError">{{ loadError }}</ErrorNote>
    <LoadingState v-else-if="!draft" />
    <template v-if="draft">
      <form class="stack" @submit.prevent="save">
        <div class="pairs">
          <FormField v-slot="{ field }" label="Server">
            <input
              v-bind="field"
              ref="server"
              v-model="draft.host"
              required
              pattern="[a-zA-Z0-9.:_\-]+"
            />
          </FormField>
          <FormField v-slot="{ field }" label="Port">
            <input
              v-bind="field"
              v-model.number="draft.port"
              type="number"
              min="1"
              max="65535"
              required
            />
          </FormField>
          <FormField v-slot="{ field }" label="From address">
            <input v-bind="field" v-model="draft.from" type="email" required />
          </FormField>
          <FormField v-slot="{ field }" label="Security">
            <select v-bind="field" v-model="draft.security">
              <option value="none">None</option>
              <option value="starttls">STARTTLS</option>
              <option value="tls">TLS</option>
            </select>
          </FormField>
        </div>
        <FormField v-slot="{ field }" label="Username">
          <input v-bind="field" v-model="draft.username" autocomplete="off" />
        </FormField>
        <FormField
          v-slot="{ field }"
          label="Password"
          :hint="
            draft.passwordSet
              ? 'Saved. Leave empty to keep it for the same server and username.'
              : 'No password saved'
          "
        >
          <input v-bind="field" v-model="password" type="password" autocomplete="new-password" />
        </FormField>
        <ActionNote :failure="saving.failure.value" :notice="saving.notice.value" />
        <button class="button" :disabled="saving.busy.value">Save</button>
      </form>
      <form class="stack test" @submit.prevent="testMail">
        <FormField v-slot="{ field }" label="Test recipient" hint="Uses the saved settings">
          <input v-bind="field" v-model="to" type="email" required />
        </FormField>
        <ErrorNote v-if="refusal"
          ><b>Test failed.</b> {{ refusal }} Until this is fixed, share invitation links by
          hand.</ErrorNote
        >
        <ActionNote :failure="testing.failure.value" :notice="testing.notice.value" />
        <button class="button" :disabled="testing.busy.value">Send test email</button>
      </form>
    </template>
  </AppCard>
</template>

<style scoped>
.pairs {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: 10px 14px;
}

.test {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
</style>
