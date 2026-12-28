<script setup lang="ts">
import type { Person, ProjectRoleName } from '@goblet/api/account';
import { roleAnswer } from '@goblet/api/platform';
import { computed, ref, useTemplateRef } from 'vue';
import { z } from 'zod';
import { people, roleHints, roles } from '../access/answers';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CheckField from '../ui/CheckField.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import PersonName from '../ui/PersonName.vue';
import StateBadge from '../ui/StateBadge.vue';
import DeactivateDialog from './DeactivateDialog.vue';
import InvitationDialog from './InvitationDialog.vue';
import InviteCard from './InviteCard.vue';
import OpenInvitations from './OpenInvitations.vue';
import PolicyCard from './PolicyCard.vue';
import RecentActivity from './RecentActivity.vue';
import RolesCard from './RolesCard.vue';

const props = defineProps<{ projectId: string }>();
const session = useSession();
const manage = computed(() => holds(session.value, 'user.manage', props.projectId));
const roleEditor = useTemplateRef('roleEditor');
const {
  data: available,
  failure: roleError,
  retry: retryRoles,
  readAgain: refreshRoles,
} = useAnswer(() => '/roles', roleAnswer.array());
const projectRoles = computed(() => available.value?.filter((r) => r.id !== 'admin') ?? []);
const names = computed<Record<string, string>>(() => ({
  ...roles,
  ...Object.fromEntries(projectRoles.value.map((r) => [r.id, r.name])),
}));
const hints: Record<string, string> = roleHints;
const path = '/projects/' + props.projectId + '/people';
const {
  data: accounts,
  failure: loadError,
  retry,
  readAgain,
} = useAnswer(() => (manage.value ? '/accounts' : path), people);
const { run, busy, failure, notice } = useAction();
const editing = ref<Person>();
const invitations = useTemplateRef('invitations');
const declining = ref<Person>();
const leaving = ref<Person>();
const chosen = ref<ProjectRoleName[]>([]);
const admin = ref(false);
/** An invitation that was just sent, whose link is shown once. */
const invited = ref<{ email: string; link: string }>();
const waiting = computed(() => accounts.value?.filter(({ state }) => state === 'pending') ?? []);
const members = computed(() => accounts.value?.filter(({ state }) => state !== 'pending') ?? []);
const count = computed(() => {
  const active = members.value.filter(({ state }) => state === 'active').length;
  const asked = waiting.value.length;
  return (
    `${String(active)} ${active === 1 ? 'member' : 'members'}` +
    (asked ? `, ${String(asked)} pending ${asked === 1 ? 'request' : 'requests'}` : '')
  );
});
const states = {
  active: { tone: 'good', sign: undefined, label: 'Active' },
  pending: { tone: 'warn', sign: 'waiting', label: 'Pending' },
  unconfirmed: { tone: 'neutral', sign: 'waiting', label: 'Unconfirmed' },
  deactivated: { tone: 'neutral', sign: 'locked', label: 'Deactivated' },
} as const;
function here(person: Person) {
  return person.roles.filter((r) => r.projectId === props.projectId).map((r) => r.role);
}
function describe(person: Person) {
  return (
    [
      ...(person.admin ? ['Admin'] : []),
      ...here(person).map((key) => names.value[key] ?? 'Custom role'),
    ].join(', ') || (person.roles.length ? 'None in this project' : 'None')
  );
}
function edit(person: Person) {
  failure.value = undefined;
  editing.value = person;
  chosen.value = here(person);
  admin.value = person.admin;
}
const refreshActivity = () =>
  queryClient.invalidateQueries({ queryKey: ['answer', '/activity?signIns=no'] });
function rolesChanged() {
  void refreshRoles();
  void refreshActivity();
}
async function refresh(id?: string) {
  editing.value = undefined;
  leaving.value = undefined;
  if (id === session.value?.account.id) window.location.replace('/');
  else await Promise.all([readAgain(), refreshRoles(), refreshActivity()]);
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
    declining.value = undefined;
    await refresh();
    return action === 'activate' ? 'Account reactivated.' : 'Sign-up declined.';
  });
}
</script>
<template>
  <PageHead title="People">
    <template v-if="holds(session, 'role.edit', projectId)" #actions
      ><button class="button" :disabled="!available" @click="roleEditor?.open()">
        Create role
      </button></template
    >
    <span v-if="accounts" class="muted">{{ count }}</span>
  </PageHead>
  <div :class="manage ? 'columns' : 'column'">
    <div class="column">
      <ErrorNote v-if="loadError || roleError" what="People" :retry="[retry, retryRoles]">{{
        loadError || roleError
      }}</ErrorNote>
      <ActionNote v-if="!editing" :failure="failure" :notice="notice" />
      <ul v-if="manage && waiting.length" class="requests" aria-label="Access requests">
        <li v-for="person in waiting" :key="person.id">
          <AppNote tone="warn">
            <b>{{ person.name }}</b>, {{ person.email }}, is waiting for a role.
            <template #actions>
              <button class="button primary" :disabled="busy || !available" @click="edit(person)">
                Assign role
              </button>
              <button class="button" :disabled="busy" @click="declining = person">Decline</button>
            </template>
          </AppNote>
        </li>
      </ul>
      <AppCard v-if="accounts || !loadError" title="Members">
        <LoadingState v-if="!accounts" />
        <DataTable v-if="accounts" :min-width="manage ? 600 : 460" fixed>
          <thead>
            <tr>
              <th scope="col" class="who">Name</th>
              <th scope="col" class="role">Role</th>
              <th scope="col" class="state">Status</th>
              <th v-if="manage" scope="col"><span class="hidden-text">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="person in members" :key="person.id">
              <th scope="row">
                <PersonName :name="person.name">{{ person.email }}</PersonName>
              </th>
              <td>{{ describe(person) }}</td>
              <td>
                <StateBadge :tone="states[person.state].tone" :sign="states[person.state].sign">{{
                  states[person.state].label
                }}</StateBadge>
              </td>
              <td v-if="manage">
                <div v-if="person.state !== 'unconfirmed'" class="page-actions">
                  <button class="link" :disabled="busy || !available" @click="edit(person)">
                    Edit roles
                  </button>
                  <button
                    v-if="person.state === 'deactivated'"
                    class="link"
                    :disabled="busy"
                    @click="change(person, 'activate')"
                  >
                    Reactivate
                  </button>
                  <span v-else-if="person.lastAdmin" class="muted"
                    >Last admin, cannot be removed</span
                  >
                  <button v-else class="link" @click="leaving = person">Deactivate</button>
                </div>
              </td>
            </tr>
          </tbody>
          <OpenInvitations
            ref="invitations"
            v-if="manage"
            :names="names"
            @sent="
              invited = $event;
              rolesChanged();
            "
          />
        </DataTable>
        <ErrorNote v-if="invitations?.loadError" what="Invitations" :retry="invitations.retry">{{
          invitations.loadError
        }}</ErrorNote>
        <ActionNote :failure="invitations?.failure" :notice="invitations?.notice" />
      </AppCard>
      <RolesCard
        v-if="available && holds(session, 'role.edit', projectId)"
        ref="roleEditor"
        :roles="available"
        :member-ids="new Set(members.filter((m) => m.state === 'active').map((m) => m.id))"
        @changed="rolesChanged"
      />
    </div>
    <div v-if="manage" class="column">
      <InviteCard
        :roles="projectRoles"
        :project-id="projectId"
        @sent="
          invited = $event;
          rolesChanged();
        "
        @added="refresh()"
      />
      <PolicyCard v-if="holds(session, 'signup.configure')" />
      <RecentActivity v-if="holds(session, 'activity.view')" :project-id="projectId" />
    </div>
  </div>
  <InvitationDialog
    v-if="invited"
    :email="invited.email"
    :link="invited.link"
    @close="invited = undefined"
  />
  <ModalDialog v-if="declining" title="Decline sign-up" @close="declining = undefined">
    <p>
      Decline {{ declining.name }} ({{ declining.email }})? They will be notified and will need to
      sign up again.
    </p>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template #actions>
      <button class="button primary" :disabled="busy" @click="change(declining, 'decline')">
        Confirm decline
      </button>
      <button class="button" @click="declining = undefined">Cancel</button>
    </template>
  </ModalDialog>
  <ModalDialog
    v-if="manage && editing"
    :title="`Roles of ${editing.name}`"
    @close="editing = undefined"
  >
    <form id="roles" class="rows" @submit.prevent="save(editing)">
      <CheckField
        v-for="{ id: key, name } in projectRoles"
        :key="key"
        v-model="chosen"
        :value="key"
        :label="name"
        :hint="hints[key] ?? 'Custom role'"
      />
      <CheckField
        v-model="admin"
        label="Admin, everywhere"
        :hint="
          editing.lastAdmin
            ? 'Another active admin is needed before this role can be removed'
            : roleHints.admin
        "
        :disabled="editing.lastAdmin"
      />
    </form>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template #actions="{ close }">
      <button
        class="button primary"
        form="roles"
        :disabled="busy || (editing.state === 'pending' && !admin && !chosen.length)"
      >
        Save roles
      </button>
      <button type="button" class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
  <DeactivateDialog
    v-if="manage && leaving && accounts"
    :person="leaving"
    :accounts="accounts"
    @close="leaving = undefined"
    @changed="refresh(leaving.id)"
  />
</template>

<style scoped>
td {
  overflow-wrap: anywhere;
}

.requests {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.who {
  width: 35%;
}

.role {
  width: 19%;
}

.state {
  width: 22%;
}
</style>
