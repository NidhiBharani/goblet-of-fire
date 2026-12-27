<script setup lang="ts">
import { builtInProjectRole, type Person, type ProjectRoleName } from '@goblet/api/account';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { people, roles } from '../access/answers';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import InvitationsCard from './InvitationsCard.vue';
import PolicyCard from './PolicyCard.vue';
import DeactivateDialog from './DeactivateDialog.vue';

const props = defineProps<{ projectId: string }>();
const session = useSession();
const manage = computed(() => holds(session.value, 'user.manage'));
const path = '/projects/' + props.projectId + '/people';
const {
  data: accounts,
  failure: loadError,
  readAgain,
} = useAnswer(() => (manage.value ? '/accounts' : path), people);
const { run, busy, failure, notice } = useAction();
const editing = ref<Person>();
const leaving = ref<Person>();
const chosen = ref<ProjectRoleName[]>([]);
const admin = ref(false);
function here(person: Person) {
  return person.roles.filter((r) => r.projectId === props.projectId).map((r) => r.role);
}
function describe(person: Person) {
  return (
    [...(person.admin ? ['Admin'] : []), ...here(person).map((key) => roles[key])].join(', ') ||
    'None'
  );
}
function edit(person: Person) {
  failure.value = undefined;
  editing.value = person;
  chosen.value = here(person);
  admin.value = person.admin;
}
async function refresh(id?: string) {
  editing.value = undefined;
  leaving.value = undefined;
  if (id === session.value?.account.id) window.location.replace('/');
  else await readAgain();
}
function save(person: Person) {
  return run(async () => {
    const current = here(person);
    if (
      current.length !== chosen.value.length ||
      chosen.value.some((key) => !current.includes(key))
    ) {
      await callApi('PUT', path + '/' + person.id, {
        body: { roles: chosen.value },
        answer: z.undefined(),
      });
    }
    if (admin.value !== person.admin)
      await callApi('PUT', '/accounts/' + person.id + '/admin', {
        body: { admin: admin.value },
        answer: z.undefined(),
      });
    await refresh(person.id);
    return 'Roles saved.';
  });
}
function change(person: Person, action: 'activate' | 'decline') {
  return run(async () => {
    await callApi('POST', '/accounts/' + person.id + '/' + action, { answer: z.undefined() });
    await refresh();
    return action === 'activate' ? 'Account reactivated.' : 'Sign-up declined.';
  });
}
</script>
<template>
  <h1>People</h1>
  <div :class="manage ? 'columns' : 'column'">
    <section class="card stack">
      <h2>{{ manage ? 'Accounts and sign-ups' : 'Members' }}</h2>
      <ErrorNote v-if="loadError || (failure && !editing)">{{ loadError || failure }}</ErrorNote>
      <p v-if="notice" role="status">{{ notice }}</p>
      <DataTable>
        <thead>
          <tr>
            <th>Name</th>
            <th>Role in this project</th>
            <th>Status</th>
            <th v-if="manage">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="person in accounts" :key="person.id">
            <th scope="row">
              {{ person.name }}
              <p class="muted">{{ person.email }}</p>
            </th>
            <td>{{ describe(person) }}</td>
            <td>{{ person.state }}</td>
            <td v-if="manage">
              <div v-if="person.state !== 'unconfirmed'" class="page-actions">
                <button class="button" :disabled="busy" @click="edit(person)">
                  {{ person.state === 'pending' ? 'Assign role' : 'Edit roles' }}
                </button>
                <button
                  v-if="person.state === 'pending'"
                  class="button"
                  :disabled="busy"
                  @click="change(person, 'decline')"
                >
                  Decline
                </button>
                <button
                  v-else-if="person.state === 'deactivated'"
                  class="button"
                  :disabled="busy"
                  @click="change(person, 'activate')"
                >
                  Reactivate
                </button>
                <span v-else-if="person.lastAdmin"
                  >The last active admin cannot be removed or deactivated. Assign another admin
                  first.</span
                >
                <button v-else class="button" @click="leaving = person">Deactivate</button>
              </div>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </section>
    <div v-if="manage" class="column">
      <InvitationsCard :project-id="projectId" @changed="readAgain()" />
      <PolicyCard v-if="holds(session, 'signup.configure')" />
    </div>
  </div>
  <ModalDialog v-if="manage && editing" labelled-by="roles" @close="editing = undefined">
    <form class="stack" @submit.prevent="save(editing)">
      <h2 id="roles">Roles · {{ editing.name }}</h2>
      <label v-for="key in builtInProjectRole.options" :key="key"
        ><input v-model="chosen" type="checkbox" :value="key" /> {{ roles[key] }}</label
      >
      <label
        ><input v-model="admin" type="checkbox" :disabled="editing.lastAdmin" /> Admin,
        everywhere</label
      >
      <p v-if="editing.lastAdmin">Another active admin is required before removing this role.</p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button
          class="button primary"
          :disabled="busy || (editing.state === 'pending' && !admin && !chosen.length)"
        >
          Save roles
        </button>
        <button type="button" class="button" @click="editing = undefined">Cancel</button>
      </div>
    </form>
  </ModalDialog>
  <DeactivateDialog
    v-if="manage && leaving && accounts"
    :person="leaving"
    :accounts="accounts"
    @close="leaving = undefined"
    @changed="refresh(leaving.id)"
  />
</template>
