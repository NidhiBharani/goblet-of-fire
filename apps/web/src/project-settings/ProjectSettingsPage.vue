<script setup lang="ts">
import { projectListSchema, projectSchema } from '@goblet/api/project';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { holds, readSession, useProject, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import ReviewPolicyCard from '../reviews/ReviewPolicyCard.vue';
import ExperimentLimitsCard from './ExperimentLimitsCard.vue';

import ArchiveCard from './ArchiveCard.vue';
import ProjectBudget from './ProjectBudget.vue';
import ExperimentDefaults from './ExperimentDefaults.vue';
const router = useRouter();
const session = useSession();
const project = useProject();
const {
  data: projects,
  failure: readFailure,
  retry,
  readAgain,
} = useAnswer(() => '/projects?archived=true', projectListSchema);
const { busy, failure, run } = useAction();
const editing = ref<{ id?: string; name: string }>();
function edit(project?: { id: string; name: string }) {
  failure.value = undefined;
  editing.value = project ?? { name: '' };
}
function close() {
  failure.value = undefined;
  editing.value = undefined;
}
function save() {
  const input = editing.value;
  if (!input) return;
  return run(async () => {
    const project = await callApi(
      input.id ? 'PUT' : 'POST',
      input.id ? '/projects/' + input.id : '/projects',
      { body: { name: input.name }, answer: projectSchema },
    );
    editing.value = undefined;
    await Promise.all([readSession(), readAgain()]);
    if (!input.id) await router.push('/projects/' + project.id + '/profiles');
  });
}
function archive(id: string, restore: boolean) {
  return run(async () => {
    await callApi('POST', '/projects/' + id + (restore ? '/restore' : '/archive'), {
      answer: projectSchema,
    });
    await Promise.all([readSession(), readAgain()]);
  });
}
</script>
<template>
  <PageHead v-if="!holds(session, 'limits.configure')" title="Archive and cleanup">
    <span class="muted">{{ project?.name }}</span>
  </PageHead>
  <PageHead v-else title="Project settings">
    <span class="muted">Defaults, budget and limits for {{ project?.name }}</span>
    <template v-if="holds(session, 'project.manage')" #actions>
      <button class="button primary" @click="edit()">New project</button>
    </template>
  </PageHead>
  <div
    v-if="project && !project.demo && holds(session, 'project.manage')"
    :key="project.id + '-defaults'"
    class="columns even"
  >
    <ExperimentDefaults v-if="holds(session, 'project.manage')" :project-id="project.id" />
    <ProjectBudget v-if="holds(session, 'budget.manage')" :project-id="project.id" />
  </div>
  <ReviewPolicyCard
    v-if="project && !project.demo && holds(session, 'policy.edit')"
    :key="project.id"
    :project-id="project.id"
  />
  <ExperimentLimitsCard v-if="holds(session, 'limits.configure') && !project?.demo" />
  <ArchiveCard v-if="project && !project.demo" :project-id="project.id" />
  <AppCard v-if="holds(session, 'project.manage')" title="Projects">
    <ErrorNote v-if="readFailure || (!editing && failure)" :retry>{{
      readFailure || failure
    }}</ErrorNote>
    <LoadingState v-if="!projects && !readFailure" />
    <DataTable v-if="projects">
      <thead>
        <tr>
          <th scope="col">Project</th>
          <th scope="col">Status</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in projects" :key="p.id">
          <th scope="row">
            <span v-if="p.archivedAt">{{ p.name }}</span><RouterLink
              v-else
              class="name"
              :to="'/projects/' + p.id + (p.demo ? '/experiments' : '/profiles')"
              >{{ p.name }}</RouterLink
            >
            <StateBadge v-if="p.demo" tone="neutral" sign="locked">Demo</StateBadge>
          </th>
          <td>
            <StateBadge v-if="p.archivedAt" tone="neutral" sign="over">Archived</StateBadge>
            <StateBadge v-else tone="good">Active</StateBadge>
          </td>
          <td>
            <div class="page-actions">
              <button
                v-if="!p.archivedAt && !p.demo"
                class="button"
                @click="edit({ id: p.id, name: p.name })"
              >
                Rename
              </button>
              <button class="button" :disabled="busy" @click="archive(p.id, !!p.archivedAt)">
                {{ p.archivedAt ? 'Restore' : 'Archive project' }}
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <ModalDialog
    v-if="editing"
    v-slot="{ close: dismiss }"
    :title="editing.id ? 'Rename project' : 'New project'"
    @close="close"
  >
    <form class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Project name" :error="failure"
        ><input v-bind="field" v-model.trim="editing.name" required
      /></FormField>
      <div class="page-actions">
        <button type="submit" class="button primary" :disabled="busy || !editing.name">
          {{ editing.id ? 'Save name' : 'Create project' }}
        </button>
        <button type="button" class="button" @click="dismiss">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>
<style scoped>
.page-actions {
  justify-content: flex-end;
}
form .page-actions {
  justify-content: flex-start;
}
</style>
