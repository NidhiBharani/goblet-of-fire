<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import AppNote from '../ui/AppNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import AppCard from '../ui/AppCard.vue';
import VersionActions from './VersionActions.vue';
import TaskValidation from './TaskValidation.vue';
import { modes, explanation } from './modes';
import { describe } from './parts';
import PageTabs from '../ui/PageTabs.vue';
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
const {
  data: task,
  failure,
  readAgain,
} = useAnswer(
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
        <RouterLink :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> / {{ task.key }}
      </template>

      <template v-if="task.archivedAt" #state
        ><StateBadge tone="neutral" sign="over">Archived</StateBadge></template
      >
      <span class="muted"
        >Version {{ task.number }}. {{ task.note }} · {{ task.state.replaceAll('_', ' ') }}</span
      >

      <template #actions
        ><div class="page-actions">
          <ItemActions
            :id="task.taskId"
            :project-id="projectId"
            kind="task"
            :name="task.name"
            :owner-id="task.ownerId"
            :archived-at="task.archivedAt"
          /><RouterLink
            v-if="!task.archivedAt && holds(session, 'task.edit', projectId)"
            class="button"
            :to="'/projects/' + projectId + '/tasks/' + task.taskId + '/edit'"
            >{{ task.hasMyDraft ? 'My draft' : 'Edit task' }}</RouterLink
          ><ShareDialog
            v-if="!task.archivedAt"
            :key="versionId"
            :project-id="projectId"
            :id="versionId"
            type="task"
          /><StartTrial
            v-if="!task.archivedAt && holds(session, 'experiment.run', projectId)"
            :project-id="projectId"
            :task-version-id="versionId"
          /></div></template
    ></PageHead>
    <PageTabs label="Task"
      ><RouterLink :to="'/projects/' + projectId + '/tasks/' + versionId">Definition</RouterLink>
      <RouterLink
        v-if="!task.archivedAt && holds(session, 'rubric.edit', projectId)"
        :to="'/projects/' + projectId + '/tasks/' + task.taskId + '/rubric'"
        >Rubric</RouterLink
      >
      <RouterLink :to="'/projects/' + projectId + '/tasks/' + task.taskId + '/versions'"
        >Versions</RouterLink
      ></PageTabs
    >
    <AppNote v-if="task.answersHidden"
      >Answers are hidden. Check expectations remain visible.</AppNote
    >
    <div class="columns">
      <div class="column">
        <AppCard title="Question">
          <div v-for="(s, i) in task.sessions" :key="i">
            <b v-if="task.sessions.length > 1">Session {{ i + 1 }}</b>
            <p class="quoted">{{ s.prompt }}</p>
          </div>
        </AppCard>
        <AppCard title="Starting files">
          <p v-if="task.startingFiles.length === 0" class="muted">None</p>
          <div v-for="file in task.startingFiles" :key="file.path">
            <p class="mono file">{{ file.path }}</p>
            <CodeBlock :label="file.path" :text="file.content" wrap />
          </div>
        </AppCard>
        <TaskValidation
          v-if="!task.archivedAt"
          :key="versionId"
          :project-id
          :task
          @ready="readAgain"
        />
        <AppCard v-if="task.criteria.length" title="Rubric">
          <p class="quoted">{{ task.reasoning }}</p>
          <p class="quoted">{{ describe(task, 'criteria') }}</p>
        </AppCard>
        <AppCard v-if="task.answer" title="Reference solution">
          <p class="quoted">{{ describe(task, 'answer') }}</p>
        </AppCard>
      </div>
      <div class="column">
        <AppCard title="Checks">
          <DataTable>
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col">Type</th>
                <th scope="col">Expected</th>
                <th>Weight</th>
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
                  <span class="mono expected"
                    >{{ check.pointer }}
                    {{
                      check.type === 'file_json_equals'
                        ? JSON.stringify(check.expected)
                        : (check.expected ??
                          check.command ??
                          check.paths?.join(', ') ??
                          (check.type === 'file_absent' ? 'File absent' : 'File present'))
                    }}</span
                  >
                  <div v-for="file in check.test_files" :key="file.path">
                    {{ file.path }}<CodeBlock :text="file.content" :label="file.path" wrap />
                  </div>
                </td>
                <td>{{ check.weight }} {{ check.required ? 'Required' : '' }}</td>
              </tr>
            </tbody>
          </DataTable>
          <p v-if="task.scoring.rule === 'weighted'">
            Weighted score · Pass mark {{ task.scoring.passMark }}% · Rubric weight
            {{ task.scoring.rubricWeight }}. Every required check and criterion must pass.
          </p>
          <p v-else class="muted">All graders must pass.</p>
        </AppCard>
        <AppCard title="Agent and tags">
          <h2>Review mode · {{ modes[task.reviewMode] }}</h2>
          <p>{{ explanation[task.reviewMode] }}</p>
          <ReviewLabel :review="task.review" :project-id="projectId" />

          <p>
            Steps {{ task.limits.steps ?? 'inherited' }} · Minutes
            {{ task.limits.minutes ?? 'inherited' }} · Memory (GB)
            {{ task.limits.memoryGb ?? 'inherited' }}
          </p>
          <dl class="values">
            <dt>Agent</dt>
            <dd>{{ task.agent.name }}</dd>
            <dt>Focus</dt>
            <dd>{{ task.tags.focus }}</dd>
            <dt>Measures</dt>
            <dd>{{ measureNames[task.tags.measures] }}</dd>
          </dl>
        </AppCard>
        <VersionActions
          v-if="!task.archivedAt && holds(session, 'task.edit', projectId)"
          :key="versionId"
          :project-id
          :version-id
        />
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
