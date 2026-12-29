<script setup lang="ts">
import { projectListSchema, projectSchema } from '@goblet/api/project';
import { z } from 'zod';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { holds, readSession, useProject, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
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
const route = useRoute();
const archived = computed(() =>
  projects.value?.find((p) => p.id === route.params['projectId'] && p.archivedAt),
);
const archiving = ref<{ name: string; id: string }>();
const { busy, failure, notice, run } = useAction();
const deleting = ref<{ name: string; id: string }>();
function remove() {
  const target = deleting.value;
  if (!target) return;
  return run(async () => {
    await callApi('DELETE', '/projects/' + target.id, { answer: z.undefined() });
    deleting.value = undefined;
    const [updated] = await Promise.all([readSession(), readAgain()]);
    if (route.params['projectId'] === target.id) {
      const next = updated.projects.find((p) => !p.demo);
      await router.replace(next ? '/projects/' + next.id + '/settings' : '/setup');
    }
    return target.name + ' deleted.';
  });
}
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
    if (!input.id) await router.push('/projects/' + project.id + '/harness-configs');
  });
}
function archive({ id, name }: { id: string; name: string }, restore: boolean) {
  return run(async () => {
    await callApi('POST', '/projects/' + id + (restore ? '/restore' : '/archive'), {
      answer: projectSchema,
    });
    archiving.value = undefined;
    await Promise.all([readSession(), readAgain()]);
    return name + (restore ? ' restored.' : ' archived.');
  });
}
</script>
<template>
  <PageHead v-if="!holds(session, 'limits.configure')" title="Archive and cleanup">
    <span class="muted">{{ project?.name }}</span>
  </PageHead>
  <PageHead v-else title="Project settings">
    <span v-if="project" class="muted">Defaults, budget and limits for {{ project.name }}</span>
    <span v-else-if="archived"
      >{{ archived.name }} is archived. Restore it in Projects to edit settings.</span
    >
    <span v-else-if="projects">This project is unavailable.</span>
    <template v-if="holds(session, 'project.manage')" #actions>
      <button class="button primary" @click="edit()">New project</button>
    </template>
  </PageHead>
  <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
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
  <ExperimentLimitsCard v-if="holds(session, 'limits.configure') && project && !project.demo" />
  <ArchiveCard v-if="project && !project.demo" :project-id="project.id" />
  <AppCard v-if="holds(session, 'project.manage')" title="Projects">
    <ErrorNote v-if="readFailure || (!editing && !archiving && !deleting && failure)" :retry>{{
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
            <div class="project-name">
              <span v-if="p.archivedAt">{{ p.name }}</span><RouterLink
                v-else
                class="name"
                :to="'/projects/' + p.id + (p.demo ? '/experiments' : '/harness-configs')"
                >{{ p.name }}</RouterLink
              >
              <StateBadge v-if="p.demo" tone="neutral" sign="locked">Demo</StateBadge>
            </div>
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
              <button
                class="button"
                :disabled="busy"
                @click="p.archivedAt ? archive(p, true) : (archiving = p)"
              >
                {{ p.archivedAt ? 'Restore' : 'Archive project' }}
              </button>
              <button
                v-if="!p.demo && holds(session, 'item.delete')"
                type="button"
                class="link destructive"
                :disabled="busy"
                @click="
                  failure = undefined;
                  deleting = p;
                "
              >
                Delete project
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <ModalDialog
    v-if="deleting"
    title="Delete project"
    @close="
      deleting = undefined;
      failure = undefined;
    "
  >
    <p>
      Delete <b>{{ deleting.name }}</b> and its starter library permanently? Only an empty project
      can be deleted. This cannot be undone.
    </p>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template #actions="{ close: dismiss }">
      <button type="button" class="button" :disabled="busy" @click="dismiss">Cancel</button>
      <button type="button" class="button destructive" :disabled="busy" @click="remove">
        Confirm deletion
      </button>
    </template>
  </ModalDialog>
  <ModalDialog v-if="archiving" title="Archive project" @close="archiving = undefined">
    <p>
      Archive {{ archiving.name }}? It will be hidden from everyone and cannot be changed until
      restored.
    </p>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template #actions>
      <button class="button primary" :disabled="busy" @click="archive(archiving, false)">
        Confirm archive
      </button>
      <button class="button" @click="archiving = undefined">Cancel</button>
    </template>
  </ModalDialog>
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
.project-name {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.page-actions {
  justify-content: flex-end;
}
form .page-actions {
  justify-content: flex-start;
}
</style>
