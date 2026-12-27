<script setup lang="ts">
import { emailKinds, mailServerSchema } from '@goblet/api/email';
import { ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';

const server = mailServerSchema
  .omit({ password: true })
  .extend({ passwordSet: z.boolean(), testInbox: z.boolean() });
const delivery = z.union([
  z.object({ success: z.literal(true) }),
  z.object({ success: z.literal(false), error: z.string() }),
]);
const emails = z.array(
  z.object({
    id: z.guid(),
    kind: z.enum(Object.keys(emailKinds)),
    to: z.string(),
    state: z.enum(['waiting', 'sent', 'failed']),
    tries: z.number(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    canSendAgain: z.boolean(),
  }),
);
const { data, failure: loadError } = useAnswer(() => '/mail-server', server);
const {
  data: rows,
  failure: listError,
  readAgain,
} = useAnswer(
  () => '/emails',
  emails,
  () => 10000,
);
const draft = ref<z.infer<typeof server>>();
watch(
  data,
  (value) => {
    if (value && !draft.value) draft.value = { ...value };
  },
  { immediate: true },
);
const password = ref(''),
  to = ref('');
const { busy, run, notice, failure } = useAction();
function save() {
  return run(async () => {
    const body = mailServerSchema.parse({ ...draft.value, password: password.value || undefined });
    draft.value = await callApi('PUT', '/mail-server', { body, answer: server });
    password.value = '';
    return 'Mail server saved.';
  });
}
function testMail() {
  return run(async () => {
    const result = await callApi('POST', '/mail-server/test', {
      body: { to: to.value },
      answer: delivery,
      limitMs: 30000,
    });
    if (!result.success) {
      failure.value = result.error;
      return;
    }
    return 'Test email sent.';
  });
}
function retry(id: string) {
  return run(async () => {
    await callApi('POST', '/emails/' + id + '/send-again', { answer: z.undefined() });
    await readAgain();
    return 'Email queued again.';
  });
}
</script>
<template>
  <section class="card stack" aria-labelledby="mail">
    <h2 id="mail">Mail server</h2>
    <ErrorNote v-if="loadError">{{ loadError }}</ErrorNote>
    <div v-if="draft" class="columns">
      <form class="stack" @submit.prevent="save">
        <p v-if="draft.testInbox">Using the local test inbox</p>
        <div class="page-actions">
          <label class="field"
            >Host<input v-model="draft.host" required pattern="[a-zA-Z0-9.:_\-]+"
          /></label>
          <label class="field"
            >Port<input v-model.number="draft.port" type="number" min="1" max="65535" required
          /></label>
          <label class="stack"
            >Security<select v-model="draft.security" class="input">
              <option value="none">None</option>
              <option value="starttls">STARTTLS</option>
              <option value="tls">TLS</option>
            </select></label
          >
        </div>
        <label class="field"
          >From address<input v-model="draft.from" type="email" required
        /></label>
        <label class="field">Username<input v-model="draft.username" autocomplete="off" /></label>
        <label class="field"
          >Mail password<input v-model="password" type="password" autocomplete="new-password"
        /></label>
        <p class="muted">
          {{
            draft.passwordSet
              ? 'Password saved. Leave blank to keep it for the same connection and username.'
              : 'No password saved.'
          }}
        </p>
        <div><button class="button primary" :disabled="busy">Save mail server</button></div>
      </form>
      <form class="stack" @submit.prevent="testMail">
        <label class="field">Test recipient<input v-model="to" type="email" required /></label>
        <button class="button" :disabled="busy">Send test using saved settings</button>
      </form>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div class="page-actions">
      <h2>Emails</h2>
      <button class="button" @click="readAgain()">Refresh emails</button>
    </div>
    <ErrorNote v-if="listError">{{ listError }}</ErrorNote>
    <DataTable>
      <thead>
        <tr>
          <th>Created</th>
          <th>Kind</th>
          <th>Recipient</th>
          <th>Status</th>
          <th>Tries</th>
          <th>Last error</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td>{{ new Date(row.createdAt).toLocaleString() }}</td>
          <td>{{ row.kind.replaceAll('_', ' ') }}</td>
          <td>{{ row.to }}</td>
          <td>{{ row.state }}</td>
          <td>{{ row.tries }}</td>
          <td>{{ row.lastError ?? '—' }}</td>
          <td>
            <button v-if="row.canSendAgain" class="button" :disabled="busy" @click="retry(row.id)">
              Send again
            </button>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </section>
</template>
