<script setup lang="ts">
import { offeredPermissions, roleAnswer, type RoleAnswer } from '@goblet/api/platform';
import { ref } from 'vue';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import DataTable from '../ui/DataTable.vue';
import FormField from '../ui/FormField.vue';
import FormRow from '../ui/FormRow.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';

const descriptions: Record<string, string> = {
  'user.view': 'See who is in the project and their roles',
  'email.send': 'Email a report, trial or review request from the platform',
  'model.view': 'See models, their limits and prices',
  'adapter.view': 'See adapters, their versions and what they support',
  'project.view': 'Open a project',
  'profile.edit': 'Create and change behaviour profiles, skills and seed memory',
  'agent.edit': 'Create and change agents',
  'agent.view': 'See agents and which config is live for each',
  'config.edit': 'Create and change configs',
  'config.view': 'See profiles, configs and their versions',
  'task.edit': 'Import, create and change tasks',
  'task.publish': 'Publish a new version of a task set',
  'task.view': 'See tasks and task sets, without the answers',
  'answer.view': 'See reference solutions, hidden tests and rubric examples',
  'rubric.edit': 'Write a rubric and test it on a few replies',
  'review.assign': 'Choose or change who reviews a task',
  'task.review': 'Review a task, and accept it or send it back',
  'rubric.view': 'See rubrics and how each task was reviewed',
  'experiment.run': 'Set up, tune and start experiments',
  'experiment.control':
    'Pause, resume, cancel, raise the spending cap and change concurrent trials',
  'experiment.view': 'See experiments, verdicts, trials, reports and spend',
  'score.regrade': 'Rescore saved replies',
  'trial.label': 'Correct a failure category',
  'report.edit': 'Write the hypothesis, notes and conclusion',
  'report.decide': 'Record the decision on a report',
  'result.export': 'Download results as JSON or CSV',
  'chat.use': 'Chat with any config',
  'chat.details': 'See how a reply was made: steps, memory, tools and cost',
  'config.live': 'Make a config live for an agent, or restore an earlier one',
  'api.manage': 'Create and revoke API keys and set their limits',
  'item.archive': 'Archive or restore agents, profiles, configs, tasks, rubrics and experiments',
};
defineProps<{ roles: RoleAnswer[] }>();
const emit = defineEmits<{ changed: [] }>();
const editing = ref(false);
const id = ref<string>();
const name = ref('');
const grants = ref<RoleAnswer['grants']>({});
const { run, busy, failure } = useAction();
function create(source?: RoleAnswer) {
  failure.value = undefined;
  id.value = source?.builtIn ? undefined : source?.id;
  name.value = id.value && source ? source.name : '';
  grants.value = { 'project.view': 'yes' };
  for (const permission of offeredPermissions) {
    const grant = source?.grants[permission];
    if (grant) grants.value[permission] = grant;
  }
  editing.value = true;
}
defineExpose({ create });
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
      emit('changed');
    } catch (error) {
      if (error instanceof Refusal && error.inUseBy?.length) {
        failure.value = error.message + ' ' + error.inUseBy.map((person) => person.name).join(', ');
        return;
      }
      throw error;
    }
  });
}
</script>
<template>
  <AppCard title="Roles">
    <ErrorNote v-if="failure && !editing">{{ failure }}</ErrorNote>
    <DataTable
      ><thead>
        <tr>
          <th>Role</th>
          <th>Type</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="role in roles" :key="role.id">
          <th scope="row">{{ role.name }}</th>
          <td>
            <StateBadge v-if="role.builtIn" tone="neutral" sign="locked">Fixed</StateBadge
            ><span v-else>Custom</span>
          </td>
          <td>
            <div class="page-actions">
              <button class="link" :disabled="busy" @click="create(role)">
                {{ role.builtIn ? 'Copy' : 'Edit' }}
              </button>
              <button v-if="!role.builtIn" class="link" :disabled="busy" @click="remove(role.id)">
                Delete role
              </button>
            </div>
          </td>
        </tr>
      </tbody></DataTable
    >
  </AppCard>
  <ModalDialog v-if="editing" :title="id ? 'Edit role' : 'Create role'" @close="editing = false">
    <form id="role-editor" class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Role name"
        ><input v-model.trim="name" v-bind="field" required maxlength="100"
      /></FormField>
      <div class="permissions">
        <FormRow
          v-for="p in offeredPermissions"
          :key="p"
          v-slot="{ labelledBy }"
          :label="descriptions[p] ?? p"
        >
          <select
            v-model="grants[p]"
            :aria-labelledby="labelledBy"
            :disabled="p === 'project.view'"
          >
            <option :value="undefined">No</option>
            <option v-if="p !== 'task.review'" value="yes">Yes</option>
            <option v-if="p !== 'task.review'" value="own">Own only</option>
            <option value="not-own">Others only</option>
          </select></FormRow
        >
      </div>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }"
      ><button form="role-editor" class="button primary" :disabled="busy">Save role</button
      ><button class="button" @click="close">Cancel</button></template
    >
  </ModalDialog>
</template>
<style scoped>
.permissions {
  max-height: 50vh;
  overflow: auto;
}
</style>
