<script setup lang="ts">
import ReviewLabel from '../reviews/ReviewLabel.vue';
import LoadingState from '../ui/LoadingState.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import { measureNames, taskVersionSchema } from '@goblet/api/task';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import { holds, useSession } from '../access/session';
const session = useSession();
import StartTrial from '../trials/StartTrial.vue';
import { checkTypeNames } from './check-types';
import NetworkPolicyCard from './NetworkPolicyCard.vue';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: task, failure } = useAnswer(
  () => `/projects/${props.projectId}/task-versions/${props.versionId}`,
  taskVersionSchema,
);
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!task" />
  <template v-if="task">
    <PageHead :title="task.name">
      <template #breadcrumb>
        <RouterLink :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> / {{ task.name }}
      </template>

      <span class="muted">Version {{ task.number }}. {{ task.note }}.</span>

      <template #actions
        ><ShareDialog
          :key="versionId"
          :project-id="projectId"
          :id="versionId"
          type="task" /><StartTrial
          v-if="holds(session, 'experiment.run', projectId)"
          :project-id="projectId"
          :task-version-id="versionId" /></template></PageHead
    ><ReviewLabel :review="task.review" :project-id="projectId" />
    <div class="columns">
      <div class="column">
        <section class="card stack" aria-labelledby="question">
          <h2 id="question">Question</h2>
          <p class="quoted">{{ task.question }}</p>
        </section>
        <section class="card stack" aria-labelledby="files">
          <h2 id="files">Starting files</h2>
          <p v-if="task.startingFiles.length === 0" class="muted">None</p>
          <div v-for="file in task.startingFiles" :key="file.path">
            <p class="mono file">{{ file.path }}</p>
            <pre class="quoted mono">{{ file.content }}</pre>
          </div>
        </section>
      </div>
      <div class="column">
        <section class="card stack" aria-labelledby="checks">
          <h2 id="checks">Checks</h2>
          <DataTable>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Type</th>
                <th scope="col">Expected</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="check in task.checks" :key="check.name">
                <th scope="row">{{ check.name }}</th>
                <td>
                  {{ checkTypeNames[check.type] }}
                  <span v-if="check.path !== null" class="mono file">{{ check.path }}</span>
                </td>
                <td>
                  <span v-if="check.expected === null" class="muted">File present</span>
                  <span v-else class="mono expected">{{ check.expected }}</span>
                </td>
              </tr>
            </tbody>
          </DataTable>
          <p class="muted">The task passes when all checks pass.</p>
        </section>
        <section class="card stack" aria-labelledby="agent">
          <h2 id="agent">Agent and tags</h2>
          <dl class="values">
            <dt>Agent</dt>
            <dd>{{ task.agent.name }}</dd>
            <dt>Focus</dt>
            <dd>{{ task.tags.focus }}</dd>
            <dt>Measures</dt>
            <dd>{{ measureNames[task.tags.measures] }}</dd>
          </dl>
        </section>
        <NetworkPolicyCard :policy="task.networkPolicy" :allowed-domains="task.allowedDomains" />
      </div>
    </div>
  </template>
</template>

<style scoped>
.file {
  display: block;
  margin-bottom: 4px;
  overflow-wrap: anywhere;
}

.expected {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
