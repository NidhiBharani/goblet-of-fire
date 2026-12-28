<script setup lang="ts">
import { measureNames, networkPolicyNames, taskVersionSchema } from '@goblet/api/task';
import { computed, ref } from 'vue';
import CopyTask from './CopyTask.vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import ItemActions from '../project-settings/ItemActions.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import StartTrial from '../trials/StartTrial.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import CheckTable from './CheckTable.vue';
import CriteriaTable from './CriteriaTable.vue';
import FileList from './FileList.vue';
import { maySend } from './may-send';
import { explanation, modes } from './modes';
import RubricTests from './RubricTests.vue';
import SendReview from './SendReview.vue';
import { standing } from './states';
import StateTag from './StateTag.vue';
import TaskValidation from './TaskValidation.vue';

const props = defineProps<{ projectId: string; versionId: string }>();
const session = useSession();
const copying = ref(false);
const {
  data: task,
  failure,
  retry,
  readAgain,
} = useAnswer(
  () => `/projects/${props.projectId}/task-versions/${props.versionId}`,
  taskVersionSchema,
  (version) => (version?.state === 'in_review' ? 3000 : false),
);
const base = computed(() => '/projects/' + props.projectId);
const mayEdit = computed(
  () => !task.value?.archivedAt && holds(session.value, 'task.edit', props.projectId),
);
/** What a review that did not accept the version is opened for. Any other is named by its label. */
const reviewLink = computed(
  () =>
    ({ in_review: 'Open review', changes_requested: 'Open requested changes' })[
      task.value?.state ?? ''
    ],
);
const limits = computed(() => {
  const { steps, minutes, memoryGb } = task.value?.limits ?? {};
  const given = [
    steps && `${String(steps)} steps`,
    minutes && `${String(minutes)} minutes`,
    memoryGb && `${String(memoryGb)} GB of memory`,
  ].filter(Boolean);
  return given.length ? given.join(', ') : 'Those of the experiment';
});
</script>

<template>
  <PageFailure v-if="failure && !task" title="Task" :retry
    ><template #breadcrumb><RouterLink :to="base + '/tasks'">Tasks</RouterLink></template
    >{{ failure }}</PageFailure
  >
  <ErrorNote v-else-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!task" />
  <template v-if="task">
    <PageHead :title="task.name">
      <template #breadcrumb>
        <RouterLink :to="base + '/tasks'">Tasks</RouterLink> / {{ task.key }}
      </template>
      <template #state
        ><StateTag :state="standing(task)" /><StateBadge
          v-if="task.archivedAt"
          tone="neutral"
          sign="over"
          >Archived</StateBadge
        ></template
      >
      <span class="muted">Version {{ task.number }}. {{ task.note }}</span>
      <template #actions
        ><div class="page-actions">
          <button v-if="mayEdit && !task.answersHidden" class="button" @click="copying = true">
            Copy task
          </button>
          <ItemActions
            :id="task.taskId"
            :project-id="projectId"
            kind="task"
            :name="task.name"
            :owner-id="task.ownerId"
            :archived-at="task.archivedAt"
          /><RouterLink
            v-if="mayEdit"
            class="button"
            :to="base + '/tasks/' + task.taskId + '/edit'"
            >{{ task.hasMyDraft ? 'My draft' : 'Edit task' }}</RouterLink
          ><ShareDialog
            v-if="!task.archivedAt"
            :id="versionId"
            :key="versionId"
            :project-id
            type="task"
          /><StartTrial
            v-if="!task.archivedAt && holds(session, 'experiment.run', projectId)"
            :project-id
            :task-version-id="versionId"
          /></div></template
    ></PageHead>
    <CopyTask
      v-if="copying && mayEdit && !task.answersHidden"
      :key="versionId"
      :project-id
      :task
      @close="copying = false"
    />
    <PageTabs label="Task"
      ><RouterLink :to="base + '/tasks/' + versionId">Definition</RouterLink>
      <RouterLink
        v-if="!task.archivedAt && holds(session, 'rubric.edit', projectId)"
        :to="base + '/tasks/' + task.taskId + '/rubric'"
        >Rubric</RouterLink
      >
      <RouterLink :to="base + '/tasks/' + task.taskId + '/versions'">Versions</RouterLink></PageTabs
    >
    <div class="columns">
      <div class="column">
        <AppCard title="Prompt">
          <div v-for="(s, i) in task.sessions" :key="i" class="stack session">
            <h3 v-if="task.sessions.length > 1">Session {{ i + 1 }}</h3>
            <p class="quoted">{{ s.prompt }}</p>
          </div>
          <p v-if="task.sessions.length > 1" class="muted">Files are reset between sessions.</p>
          <template v-if="task.startingFiles.length">
            <h3>Starting files</h3>
            <FileList :files="task.startingFiles" :open="task.startingFiles.length === 1" />
          </template>
          <p v-else class="muted">No starting files.</p>
        </AppCard>
        <AppCard v-if="task.criteria.length" title="Rubric">
          <template #aside>Pass mark {{ task.passMark }}%</template>
          <p v-if="task.reasoning">{{ task.reasoning }}</p>
          <CriteriaTable :criteria="task.criteria" :examples="!task.answersHidden" />
        </AppCard>
        <TaskValidation
          v-if="!task.archivedAt"
          :key="versionId"
          :project-id
          :task
          @ready="readAgain"
        />
        <RubricTests v-if="mayEdit && task.criteria.length" :key="versionId" :base :task />
      </div>
      <div class="column">
        <CheckTable :task />
        <AppCard title="Reference solution">
          <AppNote v-if="!task.answer" locked
            >Answers are hidden from your role. What each check expects stays visible.</AppNote
          >
          <template v-else>
            <p v-if="task.answer.finalAnswer" class="quoted">{{ task.answer.finalAnswer }}</p>
            <FileList :files="task.answer.files" />
            <p v-for="path in task.answer.removedFiles" :key="path">
              Removes <span class="mono">{{ path }}</span>
            </p>
            <details v-if="task.answer.goodReplies.length + task.answer.badReplies.length">
              <summary>
                {{ task.answer.goodReplies.length }} good and
                {{ task.answer.badReplies.length }} bad validation replies
              </summary>
              <div class="stack replies">
                <template
                  v-for="(replies, name) in {
                    Good: task.answer.goodReplies,
                    Bad: task.answer.badReplies,
                  }"
                  :key="name"
                >
                  <div v-for="(text, i) in replies" :key="i">
                    <span class="muted">{{ name }}</span>
                    <p class="quoted">{{ text.trim() }}</p>
                  </div>
                </template>
              </div>
            </details>
            <p class="muted">Hidden from the harness and Engineers.</p>
          </template>
        </AppCard>
        <AppCard title="Limits and tags">
          <dl class="values">
            <dt>Task set</dt>
            <dd>
              <RouterLink
                class="link"
                :to="{ path: base + '/tasks', query: { taskSetId: task.taskSetId } }"
                >{{ task.taskSetName }}</RouterLink
              >
            </dd>
            <dt>Focus</dt>
            <dd>{{ task.tags.focus }}</dd>
            <dt>Measures</dt>
            <dd>{{ measureNames[task.tags.measures] }}</dd>
            <dt>Limits</dt>
            <dd>{{ limits }}</dd>
            <dt>Network policy</dt>
            <dd>{{ networkPolicyNames[task.networkPolicy] }}</dd>
            <template v-if="task.networkPolicy === 'limited'">
              <dt>Allowed domains</dt>
              <dd>
                <div v-for="domain in task.allowedDomains" :key="domain" class="mono">
                  {{ domain }}
                </div>
              </dd>
            </template>
          </dl>
        </AppCard>
        <AppCard title="Review">
          <template #aside>{{ modes[task.reviewMode] }}</template>
          <p>{{ explanation[task.reviewMode] }}</p>
          <template v-if="reviewLink && task.review.reviewId">
            <p v-if="task.state === 'changes_requested'">The review asks for changes.</p>
            <RouterLink class="link" :to="base + '/reviews/' + task.review.reviewId">{{
              reviewLink
            }}</RouterLink>
          </template>
          <ReviewLabel
            v-else-if="task.review.reviewId || task.state !== 'draft'"
            :review="task.review"
            :project-id="projectId"
          />
          <SendReview
            v-if="!task.archivedAt && maySend(session, projectId, task)"
            :key="versionId"
            :base
            :task
            @changed="readAgain"
          />
        </AppCard>
      </div>
    </div>
  </template>
</template>

<style scoped>
.session {
  gap: 4px;
}

.replies {
  margin-top: 8px;
}
</style>
