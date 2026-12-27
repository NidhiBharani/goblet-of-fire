<script setup lang="ts">
import { projectListSchema, projectSchema } from '@goblet/api/project';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { holds, readSession, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormRow from '../ui/FormRow.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import ReviewPolicyCard from '../reviews/ReviewPolicyCard.vue';
import { useProject } from '../access/session';
const project = useProject();
import ExperimentLimitsCard from './ExperimentLimitsCard.vue';

const router = useRouter();
const session = useSession();
const {
  data: projects,
  failure: readFailure,
  readAgain,
} = useAnswer(() => '/projects?archived=true', projectListSchema);
const { busy, failure, run } = useAction();
const editing = ref<{ id?: string; name: string }>();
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
  <PageHead title="Project settings"
    ><template #actions>
      <button
        v-if="holds(session, 'project.manage')"
        class="button primary"
        @click="
          failure = undefined;
          editing = { name: '' };
        "
      >
        New project
      </button>
    </template></PageHead
  >
  <section v-if="holds(session, 'project.manage')" class="card stack">
    <h2>Projects</h2>
    <ErrorNote v-if="readFailure || (!editing && failure)">{{ readFailure || failure }}</ErrorNote>
    <DataTable
      ><thead>
        <tr>
          <th>Project</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in projects" :key="p.id">
          <th scope="row">
            <span v-if="p.archivedAt">{{ p.name }}</span><RouterLink
              v-else
              class="link"
              :to="'/projects/' + p.id + '/profiles'"
              >{{ p.name }}</RouterLink
            >
          </th>
          <td>{{ p.archivedAt ? 'Archived' : 'Active' }}</td>
          <td>
            <div class="page-actions">
              <button
                v-if="!p.archivedAt"
                class="button"
                @click="
                  failure = undefined;
                  editing = { id: p.id, name: p.name };
                "
              >
                Rename
              </button>
              <button class="button" :disabled="busy" @click="archive(p.id, !!p.archivedAt)">
                {{ p.archivedAt ? 'Restore' : 'Archive project' }}
              </button>
            </div>
          </td>
        </tr>
      </tbody></DataTable
    >
  </section>
  <ModalDialog
    v-if="editing"
    labelled-by="project-title"
    @close="
      editing = undefined;
      failure = undefined;
    "
  >
    <form class="stack" @submit.prevent="save">
      <h2 id="project-title">{{ editing.id ? 'Rename project' : 'New project' }}</h2>
      <FormRow v-slot="{ labelledBy }" label="Project name" :error="failure"
        ><input v-model.trim="editing.name" class="input" :aria-labelledby="labelledBy" required
      /></FormRow>
      <div class="page-actions">
        <button type="submit" class="button primary" :disabled="busy || !editing.name">
          {{ editing.id ? 'Save name' : 'Create project' }}
        </button>
        <button
          type="button"
          class="button"
          @click="
            editing = undefined;
            failure = undefined;
          "
        >
          Cancel
        </button>
      </div>
    </form></ModalDialog
  >
  <ReviewPolicyCard
    v-if="project && holds(session, 'policy.edit')"
    :key="project.id"
    :project-id="project.id"
  /><ExperimentLimitsCard />
</template>
