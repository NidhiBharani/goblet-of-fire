<script setup lang="ts">
import { offeredPermissions, roleAnswer, type RoleAnswer } from '@goblet/api/platform';
import { ref } from 'vue';
import { z } from 'zod';
import { listed } from '../access/answers';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import CheckField from '../ui/CheckField.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { areas, ownable } from './role-permissions';

type Offered = (typeof offeredPermissions)[number];

defineProps<{ roles: RoleAnswer[]; memberIds: Set<string> }>();
const emit = defineEmits<{ changed: [] }>();
const groups = areas.map(({ name, permissions }) => ({
  name,
  permissions: offeredPermissions.flatMap((id) =>
    permissions[id] ? [{ id, label: permissions[id] }] : [],
  ),
}));
const editing = ref(false);
const id = ref<string>();
const copied = ref<string>();
const name = ref('');
const grants = ref<RoleAnswer['grants']>({});
const { run, busy, failure } = useAction();

/** Opens the editor empty, on a copy of a built-in role, or on a custom role to change it. */
function open(source?: RoleAnswer) {
  failure.value = undefined;
  id.value = source?.builtIn ? undefined : source?.id;
  copied.value = source?.builtIn ? source.name : undefined;
  name.value = id.value && source ? source.name : '';
  grants.value = { 'project.view': 'yes' };
  for (const permission of offeredPermissions) {
    const grant = source?.grants[permission];
    if (grant) grants.value[permission] = grant;
  }
  editing.value = true;
}
defineExpose({ open });

function choose(permission: Offered, on: boolean) {
  if (!on) Reflect.deleteProperty(grants.value, permission);
  // Nobody reviews their own task, whatever their role.
  else grants.value[permission] = permission === 'task.review' ? 'not-own' : 'yes';
}
function hintOf(permission: Offered): string {
  if (permission === 'project.view') return 'Part of every role';
  return permission === 'task.review' ? 'Only tasks written by others' : '';
}
/** An older or imported role can hold a scope that is not offered, and it stays in view. */
function hasScope(permission: Offered): boolean {
  const grant = grants.value[permission];
  if (!grant || permission === 'task.review') return false;
  return ownable.has(permission) || grant !== 'yes';
}
/** Each person or open invitation once, whatever the number of projects. */
function holders(role: Pick<RoleAnswer, 'inUseBy'>): string[] {
  return [...new Map(role.inUseBy?.map((held) => [held.id, held.name])).values()];
}
function save() {
  return run(async () => {
    await callApi(id.value ? 'PUT' : 'POST', id.value ? '/roles/' + id.value : '/roles', {
      body: { name: name.value, grants: grants.value },
      answer: roleAnswer,
    });
    editing.value = false;
    emit('changed');
  });
}
function remove(key: string) {
  return run(async () => {
    try {
      await callApi('DELETE', '/roles/' + key, { answer: z.undefined() });
    } catch (error) {
      if (!(error instanceof Refusal && error.inUseBy?.length)) throw error;
      failure.value = `${error.message} Held by ${listed(holders(error))}.`;
      return;
    }
    emit('changed');
  });
}
</script>

<template>
  <AppCard title="Roles">
    <ErrorNote v-if="failure && !editing">{{ failure }}</ErrorNote>
    <DataTable>
      <thead>
        <tr>
          <th scope="col">Role</th>
          <th scope="col">Type</th>
          <th scope="col" class="number">Held by</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="role in roles" :key="role.id">
          <th scope="row">{{ role.name }}</th>
          <td>
            <StateBadge v-if="role.builtIn" tone="neutral" sign="locked">Fixed</StateBadge>
            <template v-else>Custom</template>
          </td>
          <td class="number">
            {{ new Set(role.inUseBy?.filter((p) => memberIds.has(p.id)).map((p) => p.id)).size }}
          </td>
          <td>
            <div class="page-actions">
              <button class="link" type="button" :disabled="busy" @click="open(role)">
                {{ role.builtIn ? 'Copy' : 'Edit' }}
              </button>
              <button
                v-if="!role.builtIn"
                class="link"
                type="button"
                :disabled="busy"
                @click="remove(role.id)"
              >
                Delete role
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <ModalDialog v-if="editing" :title="id ? 'Edit role' : 'Create role'" @close="editing = false">
    <form id="role-editor" class="stack" @submit.prevent="save">
      <FormField
        v-slot="{ field }"
        label="Role name"
        :hint="copied ? `Starts with the permissions of ${copied}` : ''"
        ><input v-bind="field" v-model.trim="name" required maxlength="100"
      /></FormField>
      <div class="permissions" tabindex="0" role="group" aria-label="Permissions">
        <fieldset v-for="group in groups" :key="group.name">
          <legend>{{ group.name }}</legend>
          <div
            v-for="{ id: permission, label } in group.permissions"
            :key="permission"
            class="line"
          >
            <CheckField
              :model-value="!!grants[permission]"
              :label="label"
              :hint="hintOf(permission)"
              :disabled="permission === 'project.view'"
              @update:model-value="choose(permission, $event)"
            />
            <select
              v-if="hasScope(permission)"
              v-model="grants[permission]"
              :aria-label="'Applies to: ' + label"
            >
              <option value="yes">Everyone’s</option>
              <option value="own">Own only</option>
              <option v-if="grants[permission] === 'not-own'" value="not-own">Others’ only</option>
            </select>
          </div>
        </fieldset>
      </div>
      <p class="muted">Permissions that change the whole platform stay with Admin.</p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }"
      ><button form="role-editor" class="button primary" :disabled="busy">Save role</button
      ><button class="button" type="button" @click="close">Cancel</button></template
    >
  </ModalDialog>
</template>

<style scoped>
.permissions {
  max-height: 50vh;
  padding: 0 12px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 10px 0;
  border: 0;
}

fieldset + fieldset {
  border-top: 1px solid var(--border);
}

legend {
  float: left;
  width: 100%;
  padding: 0 0 4px;
  color: var(--muted);
}

.line {
  display: flex;
  clear: both;
  align-items: center;
  gap: 12px;
  min-height: 34px;
}

.line > :first-child {
  flex: 1;
}

.line > select {
  flex: none;
}
</style>
