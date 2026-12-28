<script setup lang="ts">
import { roleAnswer } from '@goblet/api/platform';
import { grantsOf } from '@goblet/api/permissions';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { z } from 'zod';
import { people } from '../access/answers';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import AllowedMark from '../ui/AllowedMark.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CopyButton from '../ui/CopyButton.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

const props = defineProps<{
  root: string;
  path: string;
  /** Whether this person may see reply details, and so give them to a key. */
  mayDetail: boolean;
}>();
const open = defineModel<boolean>({ required: true });
const key = z.object({
  id: z.guid(),
  name: z.string(),
  details: z.boolean(),
  revokedAt: z.iso.datetime().nullable(),
  legacyArchivedAt: z.iso.datetime().nullable(),
});
const {
  data: keys,
  failure: keyError,
  readAgain,
  retry,
} = useAnswer(() => props.path + '/api-keys', key.array());
const {
  data: members,
  failure: peopleError,
  retry: retryMembers,
} = useAnswer(() => props.root + '/people', people);
const {
  data: roles,
  failure: roleError,
  retry: retryRoles,
} = useAnswer(() => '/roles', roleAnswer.array());
const custom = computed(() => new Map(roles.value?.map((r) => [r.id, r.grants])));
const revoking = ref<z.infer<typeof key>>();
const rows = computed(
  () =>
    roles.value &&
    members.value
      ?.filter((p) => p.state === 'active')
      .map((p) => ({
        id: p.id,
        name: p.name,
        grants: grantsOf(
          p.admin ? ['admin'] : p.roles.map((r) => r.role),
          'their-projects',
          custom.value,
        ),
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
    revoking.value = undefined;
    await readAgain();
  });
}
</script>
<template>
  <AppCard title="Access">
    <ErrorNote
      v-if="roleError || peopleError || keyError || (!open && failure)"
      :retry="[retry, retryMembers, retryRoles]"
      >{{ roleError || peopleError || keyError || failure }}</ErrorNote
    >
    <DataTable>
      <thead>
        <tr>
          <th scope="col">User or key</th>
          <th scope="col">Chat</th>
          <th scope="col">API</th>
          <th scope="col">Details</th>
          <th scope="col"><span class="hidden-text">Key</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <th scope="row">{{ row.name }}</th>
          <td><AllowedMark :allowed="!!row.grants['chat.use']" /></td>
          <td><AllowedMark :allowed="!!row.grants['api.manage']" /></td>
          <td><AllowedMark :allowed="!!row.grants['chat.details']" /></td>
          <td></td>
        </tr>
        <tr v-for="entry in keys" :key="entry.id">
          <th scope="row">{{ entry.name }}</th>
          <td><AllowedMark :allowed="false" /></td>
          <td><AllowedMark :allowed="!entry.revokedAt && !entry.legacyArchivedAt" /></td>
          <td>
            <AllowedMark :allowed="entry.details && !entry.revokedAt && !entry.legacyArchivedAt" />
          </td>
          <td class="number">
            <span v-if="entry.revokedAt" class="muted">Revoked</span>
            <span v-else-if="entry.legacyArchivedAt" class="muted">Archived</span>
            <button v-else class="link" :disabled="busy" @click="revoking = entry">Revoke</button>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p class="muted">
      Each key works only for this API deployment. Details include steps, memory, tools and cost.
    </p>
    <RouterLink class="button" :to="root + '/people'">People and roles</RouterLink>
  </AppCard>
  <ModalDialog v-if="revoking" title="Revoke key" @close="revoking = undefined">
    <p>
      Revoke {{ revoking.name }}? Clients using this key will lose access immediately. This cannot
      be undone.
    </p>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template #actions>
      <button class="button primary" :disabled="busy" @click="revoke(revoking.id)">
        Revoke key
      </button>
      <button class="button" :disabled="busy" @click="revoking = undefined">Cancel</button>
    </template>
  </ModalDialog>
  <ModalDialog v-if="open" v-slot="{ close: dismiss }" title="Create key" @close="close">
    <template v-if="secret">
      <AppNote tone="warn">Copy this key now. It will only be shown once.</AppNote>
      <input class="mono" aria-label="New API key" readonly :value="secret" />
      <div class="page-actions">
        <CopyButton label="Copy key" :text="secret" /><button
          class="button primary"
          type="button"
          @click="dismiss"
        >
          Done
        </button>
      </div>
    </template>
    <form v-else class="stack" @submit.prevent="create">
      <FormField v-slot="{ field }" label="Key name"
        ><input v-bind="field" v-model.trim="name" required maxlength="150"
      /></FormField>
      <label class="check"
        ><input v-model="details" type="checkbox" :disabled="!mayDetail" /> Include reply
        details</label
      >
      <p class="muted">
        Details are the steps, memory, tools and cost of a reply.
        <template v-if="!mayDetail"
          >Your role cannot view them, so your keys leave them out.</template
        >
      </p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="busy || !name">Create key</button
        ><button type="button" class="button" @click="dismiss">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>
<style scoped>
.check {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
