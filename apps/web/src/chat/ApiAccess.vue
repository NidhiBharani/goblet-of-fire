<script setup lang="ts">
import { grantsOf } from '@goblet/api/permissions';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { z } from 'zod';
import { people } from '../access/answers';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import CopyButton from './CopyButton.vue';

const props = defineProps<{ root: string; path: string }>();
const open = defineModel<boolean>({ required: true });
const key = z.object({
  id: z.guid(),
  name: z.string(),
  details: z.boolean(),
  revokedAt: z.iso.datetime().nullable(),
});
const {
  data: keys,
  failure: keyError,
  readAgain,
} = useAnswer(() => props.path + '/api-keys', key.array());
const { data: members, failure: peopleError } = useAnswer(() => props.root + '/people', people);
const rows = computed(() =>
  members.value
    ?.filter((p) => p.state === 'active')
    .map((p) => ({
      id: p.id,
      name: p.name,
      grants: grantsOf(p.admin ? ['admin'] : p.roles.map((r) => r.role), 'their-projects'),
    })),
);
const { run, busy, failure } = useAction();
const name = ref('');
const details = ref(false);
const secret = ref('');
function close() {
  open.value = false;
  secret.value = '';
  details.value = false;
  name.value = '';
  failure.value = undefined;
}
function create() {
  return run(async () => {
    const result = await callApi('POST', props.path + '/api-keys', {
      body: { name: name.value, details: details.value },
      answer: key.extend({ key: z.string() }),
    });
    if (open.value) secret.value = result.key;
    await readAgain();
  });
}
function revoke(id: string) {
  return run(async () => {
    await callApi('DELETE', props.path + '/api-keys/' + id, {
      answer: key.pick({ revokedAt: true }),
    });
    await readAgain();
  });
}
</script>
<template>
  <section class="card stack">
    <h2>Access</h2>
    <ErrorNote v-if="peopleError || keyError || (!open && failure)">{{
      peopleError || keyError || failure
    }}</ErrorNote>
    <DataTable>
      <thead>
        <tr>
          <th>User or key</th>
          <th>Chat</th>
          <th>API</th>
          <th>Details</th>
          <th>Key</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <th scope="row">{{ row.name }}</th>
          <td>{{ row.grants['chat.use'] ? 'Yes' : 'No' }}</td>
          <td>{{ row.grants['api.manage'] ? 'Yes' : 'No' }}</td>
          <td>{{ row.grants['chat.details'] ? 'Yes' : 'No' }}</td>
          <td></td>
        </tr>
        <tr v-for="entry in keys" :key="entry.id">
          <th scope="row">{{ entry.name }}</th>
          <td>No</td>
          <td>{{ entry.revokedAt ? 'No' : 'Yes' }}</td>
          <td>{{ entry.details && !entry.revokedAt ? 'Yes' : 'No' }}</td>
          <td>
            <span v-if="entry.revokedAt" class="muted">Revoked</span>
            <button v-else class="button" :disabled="busy" @click="revoke(entry.id)">Revoke</button>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p class="muted">
      People with API access can issue keys. Every call requires a key. Details include steps,
      memory, tools and cost.
    </p>
    <RouterLink class="button" :to="root + '/people'">People and roles</RouterLink>
    <ModalDialog v-if="open" labelled-by="key-title" @close="close">
      <div class="stack">
        <h2 id="key-title">Create key</h2>
        <template v-if="secret">
          <p>Copy this key now. It will only be shown once.</p>
          <input class="input mono" aria-label="New API key" readonly :value="secret" />
          <div class="page-actions">
            <CopyButton label="Copy key" :text="secret" /><button
              class="button primary"
              @click="close"
            >
              Done
            </button>
          </div>
        </template>
        <form v-else class="stack" @submit.prevent="create">
          <label for="key-name">Key name</label>
          <input id="key-name" v-model.trim="name" required class="input" maxlength="150" />
          <label><input v-model="details" type="checkbox" /> Include reply details</label>
          <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
          <div class="page-actions">
            <button class="button primary" :disabled="busy || !name">Create key</button
            ><button type="button" class="button" @click="close">Cancel</button>
          </div>
        </form>
      </div>
    </ModalDialog>
  </section>
</template>
