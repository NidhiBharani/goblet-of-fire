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
import { stepLimits } from './parts';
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
const assessments = computed(() => {
  const t = task.value;
  if (!t) return [];
  return [
    ...t.steps.map((item, i) => ({ name: 'Step ' + String(i + 1), item })),
    ...(t.checks.length || t.criteria.length ? [{ name: 'Task', item: t }] : []),
  ];
});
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
        ><StateBadge v-else-if="task.disabled" tone="warn">Disabled</StateBadge></template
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
            :disabled="task.disabled"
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
            v-if="!task.archivedAt && !task.disabled && holds(session, 'experiment.run', projectId)"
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
        v-if="!task.archivedAt && !task.disabled && holds(session, 'rubric.edit', projectId)"
        :to="base + '/tasks/' + task.taskId + '/rubric'"
        >Rubric</RouterLink
      >
      <RouterLink :to="base + '/tasks/' + task.taskId + '/versions'">Versions</RouterLink></PageTabs
    >
    <AppNote v-if="task.oracleReviewId">
      <RouterLink class="link" :to="base + '/reviews/' + task.oracleReviewId">
        Open the latest Oracle feedback
      </RouterLink>
      for version {{ task.number }}.
    </AppNote>
    <div class="columns">
      <div class="column">
        <AppCard title="Task steps">
          <template #aside>Overall pass mark {{ task.overallPassMark }}%</template>
          <div v-for="(s, i) in task.steps" :key="i" class="stack session">
            <h3>Step {{ i + 1 }} · Session {{ s.session }}</h3>
            <p class="quoted">{{ s.prompt }}</p>
            <p class="muted">
              {{
                i === 0
                  ? 'Initial workspace'
                  : s.resetWorkspace
                    ? 'Reset workspace'
                    : 'Keep workspace'
              }}
              · Weight {{ s.weight }} {{ s.required ? ' · Required' : ''
              }}{{ s.stopOnFailure ? ' · Stop on failure' : '' }}
            </p>
            <p v-if="stepLimits(s.limits).length" class="muted">
              {{ stepLimits(s.limits).join(' · ') }}
            </p>
            <FileList v-if="s.files.length" :files="s.files" />
          </div>
          <p v-if="task.checks.length || task.criteria.length" class="muted">
            Task assessment weight {{ task.taskWeight }}
          </p>
          <template v-if="task.startingFiles.length">
            <h3>Starting files</h3>
            <FileList :files="task.startingFiles" :open="task.startingFiles.length === 1" />
          </template>
          <p v-else class="muted">No starting files.</p>
        </AppCard>
        <TaskValidation
          v-if="!task.archivedAt"
          :key="versionId"
          :project-id
          :task
          @ready="readAgain"
        />
        <RubricTests
          v-if="mayEdit && assessments.some((a) => a.item.criteria.length)"
          :key="versionId"
          :base
          :task
        />
      </div>
      <div class="column">
        <template v-for="{ name, item } in assessments" :key="name">
          <CheckTable :task="item" :title="name + ' graders'" />
          <AppCard v-if="item.criteria.length" :title="name + ' rubric'">
            <template #aside>Pass mark {{ item.passMark }}%</template>
            <p v-if="item.reasoning">{{ item.reasoning }}</p>
            <CriteriaTable :criteria="item.criteria" :examples="!task.answersHidden" />
          </AppCard>
          <AppCard :title="name + ' reference solution'">
            <AppNote v-if="!item.answer" locked
              >Answers are hidden from your role. What each check expects stays visible.</AppNote
            >
            <template v-else>
              <p v-if="item.answer.finalAnswer" class="quoted">{{ item.answer.finalAnswer }}</p>
              <FileList :files="item.answer.files" />
              <p v-for="path in item.answer.removedFiles" :key="path">
                Removes <span class="mono">{{ path }}</span>
              </p>
              <details v-if="item.answer.goodReplies.length + item.answer.badReplies.length">
                <summary>
                  {{ item.answer.goodReplies.length }} good and
                  {{ item.answer.badReplies.length }} bad validation replies
                </summary>
                <div class="stack replies">
                  <template
                    v-for="(replies, kind) in {
                      Good: item.answer.goodReplies,
                      Bad: item.answer.badReplies,
                    }"
                    :key="kind"
                  >
                    <div v-for="(text, i) in replies" :key="i">
                      <span class="muted">{{ kind }}</span>
                      <p class="quoted">{{ text.trim() }}</p>
                    </div>
                  </template>
                </div>
              </details>
              <p class="muted">Hidden from the harness and Engineers.</p>
            </template>
          </AppCard>
        </template>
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
