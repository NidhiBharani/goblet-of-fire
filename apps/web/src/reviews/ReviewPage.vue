<script setup lang="ts">
import ShareDialog from '../sharing/ShareDialog.vue';
import { computed, ref, watch } from 'vue';
import { reviewDetailSchema, summarySchema } from '@goblet/api/reviews';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import { modes } from '../tasks/modes';
import DataTable from '../ui/DataTable.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import PageHead from '../ui/PageHead.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import { reviewState } from '../tasks/states';
import StateTag from '../tasks/StateTag.vue';
import { showMoment } from '../experiments/show-moment';
import ReviewTask from './ReviewTask.vue';
import ReviewChecklist from './ReviewChecklist.vue';
import ReturnedChanges from './ReturnedChanges.vue';
import ReviewOutcome from './ReviewOutcome.vue';
import { reasonFor, requested, titles, type Edit } from './review';
const props = defineProps<{ projectId: string; reviewId: string }>();
const session = useSession();
const base = computed(() => '/projects/' + props.projectId);
const path = () => base.value + '/reviews/' + props.reviewId;
const {
  data: r,
  failure: readError,
  retry,
  readAgain,
} = useAnswer(path, reviewDetailSchema, (row) =>
  row?.state === 'ai_running'
    ? 1500
    : row && ['open', 'declined'].includes(row.state)
      ? 3000
      : row?.outcome === 'changes_requested'
        ? 8000
        : false,
);
const author = computed(() => !!r.value && r.value.authorId === session.value?.account.id);
const manage = computed(() => author.value && holds(session.value, 'task.edit', props.projectId));
const canReview = computed(
  () => !!r.value?.mine && !author.value && !r.value.answersHidden && r.value.state === 'open',
);
const returned = computed(
  () =>
    manage.value &&
    r.value?.outcome === 'changes_requested' &&
    (r.value.mode !== 'ai_only' || !!r.value.ai?.submittedBy),
);
const {
  data: queue,
  failure: queueError,
  retry: retryQueue,
} = useAnswer(
  () => base.value + '/reviews',
  summarySchema.array(),
  () => (canReview.value ? 10000 : false),
);
const others = computed(() =>
  queue.value?.filter((row) => row.mine && row.id !== props.reviewId && row.state === 'open'),
);
const changeCount = computed(() => (r.value ? requested(r.value).length : 0));
/** An item approved as a whole is not accepted while a change to it is requested. */
const accepted = computed(() =>
  r.value?.answers.filter(({ check }) =>
    r.value?.outcomes.some((o) => o.check === check && o.outcome === 'approved'),
  ),
);
const revising = computed(
  () =>
    manage.value &&
    r.value?.mode === 'ai_only' &&
    !r.value.ai?.submittedBy &&
    r.value.outcome === 'changes_requested',
);
const declining = ref(false);
const reason = ref('');
const message = ref('');
const { busy, run, failure } = useAction();
watch(path, () => {
  declining.value = false;
  reason.value = '';
  message.value = '';
  failure.value = undefined;
});
function edit({ path: part, method, body, success }: Edit) {
  return run(async () => {
    const url =
      part === 'retry'
        ? base.value + '/task-versions/' + (r.value?.versionId ?? '') + '/reviews'
        : path() + part;
    try {
      await callApi(method ?? 'POST', url, { body, answer: reviewDetailSchema });
      success?.();
    } finally {
      await readAgain();
    }
  });
}
</script>
<template>
  <PageFailure v-if="readError && !r" title="Review" :retry
    ><template #breadcrumb><RouterLink :to="base + '/tasks'">Tasks</RouterLink></template
    >{{ readError }}</PageFailure
  >
  <ErrorNote v-else-if="readError" :retry>{{ readError }}</ErrorNote>
  <LoadingState v-else-if="!r" />
  <template v-else>
    <PageHead :title="r.name">
      <template #breadcrumb>
        <template v-if="r.mine"
          ><RouterLink :to="base + '/reviews'">Reviews</RouterLink> /
          <RouterLink :to="base + '/tasks/' + r.versionId">{{ r.key }}</RouterLink>, version
          {{ r.number }}</template
        >
        <template v-else
          ><RouterLink :to="base + '/tasks'">Tasks</RouterLink> /
          <RouterLink :to="base + '/tasks/' + r.versionId">{{ r.key }}</RouterLink>, version
          {{ r.number }} / Review</template
        >
        /
        <RouterLink :to="{ path: base + '/tasks', query: { taskSetId: r.taskSetId } }">{{
          r.taskSetName
        }}</RouterLink>
      </template>
      <template #state>
        <StateBadge v-if="returned" tone="warn"
          >{{ counted(changeCount, 'change') }} requested</StateBadge
        >
        <StateBadge
          v-else-if="r.mode === 'ai_only' && r.state === 'finished' && !r.answersHidden"
          :tone="r.outcome === 'accepted' ? 'good' : 'warn'"
          >{{ counted(r.findings.length, 'issue') }} found</StateBadge
        >
        <StateTag v-else :state="reviewState(r)" />
      </template>
      <span v-if="r.state === 'advisory'" class="muted">
        Oracle feedback
        <template v-if="r.ai?.submittedBy">submitted by {{ r.ai.submittedBy.name }}</template>
        on {{ showMoment(r.createdAt) }}. The review status is unchanged.
      </span>
      <span v-else-if="r.ai?.submittedBy" class="muted">
        Oracle review submitted by {{ r.ai.submittedBy.name }} on {{ showMoment(r.ai.at) }}.
      </span>
      <span v-else-if="returned" class="muted"
        >Version {{ r.number }}, reviewed by {{ r.reviewer }}</span
      >
      <span v-else class="muted"
        >{{ r.previousId ? 'Changes submitted' : 'Submitted' }} by {{ r.author }} on
        {{ showMoment(r.createdAt) }}. Review mode:
        {{ modes[r.mode].replace('Human', 'human') }}.</span
      >
      <template #actions>
        <div class="page-actions">
          <ShareDialog :id="reviewId" :key="reviewId" :project-id type="review" />
          <RouterLink
            v-if="
              r.mode === 'ai_only' &&
              r.state === 'finished' &&
              holds(session, 'task.edit', projectId)
            "
            class="button"
            :to="base + '/tasks/' + r.taskId + '/edit#review-mode'"
            >Change review mode</RouterLink
          >
          <button v-if="canReview" class="button" @click="declining = !declining">
            Decline review
          </button>
          <button
            v-if="manage && r.state === 'ai_failed'"
            class="button primary"
            :disabled="busy"
            @click="edit({ path: 'retry', body: { reviewerId: r.reviewerId } })"
          >
            Retry AI review
          </button>
          <button
            v-if="manage && !['finished', 'withdrawn', 'advisory'].includes(r.state)"
            class="button"
            :disabled="busy"
            @click="edit({ path: '/withdraw' })"
          >
            Withdraw
          </button>
        </div></template
      >
    </PageHead>
    <AppNote v-if="r.state === 'withdrawn'" announce tone="warn"
      >The author withdrew this review. No decision is needed.</AppNote
    >
    <AppNote v-if="r.state === 'declined'" tone="warn"
      ><b>Declined.</b> {{ r.declineReason }} Choose another reviewer on the task.</AppNote
    >
    <AppNote v-if="r.state === 'ai_failed'" tone="bad"
      >{{ r.ai?.failure ?? 'No reason was recorded.' }} This version has not been accepted.</AppNote
    >
    <AppNote v-if="r.state === 'ai_running'">AI review in progress.</AppNote>
    <AppNote v-if="r.outcome === 'accepted'" tone="good"
      ><b>Version {{ r.number }} accepted,</b> {{ r.review.label }}.
      <p v-for="(d, i) in r.review.dismissed" :key="i">
        Dismissed. {{ d.finding }}: {{ d.reason }}
      </p></AppNote
    >
    <AppCard v-if="canReview && declining" title="Decline review"
      ><FormField v-slot="{ field }" label="Reason for declining">
        <textarea v-bind="field" v-model="reason" required />
      </FormField>
      <button
        class="button"
        :disabled="busy || !reason.trim()"
        @click="edit({ path: '/decline', body: { reason } })"
      >
        Confirm decline
      </button></AppCard
    >
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <ReviewOutcome v-if="r.answersHidden" :review="r" />
    <div v-else :key="reviewId" class="columns" :class="{ even: !returned }">
      <div class="column">
        <ReturnedChanges v-if="returned" :review="r" :base="base" :pending="busy" @edit="edit" />
        <ReviewTask v-else :review="r" :base="base" />
        <AppCard v-if="canReview && r.mode === 'ai_and_human'" title="Other assigned reviews">
          <ErrorNote v-if="queueError" :retry="retryQueue">{{ queueError }}</ErrorNote>
          <DataTable v-else-if="others?.length">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">Review mode</th>
                <th scope="col">Assigned</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in others" :key="row.id">
                <th scope="row">
                  <div class="muted">{{ row.taskSetName }}</div>
                  <RouterLink class="link" :to="base + '/reviews/' + row.id"
                    >{{ row.key }}, version {{ row.number }}</RouterLink
                  >
                </th>
                <td>{{ modes[row.mode] }}</td>
                <td>{{ showMoment(row.assignedAt) }}</td>
              </tr>
            </tbody>
          </DataTable>
          <p v-else-if="others" class="muted">No other open reviews.</p>
        </AppCard>
      </div>
      <div class="column">
        <AppCard v-if="returned && !r.ai?.submittedBy" title="Accepted">
          <p v-if="!accepted?.length" class="muted">No item was accepted.</p>
          <StateLine v-for="a in accepted" :key="a.check" tone="good"
            >{{ titles[a.check] }}{{ r.ai?.answers ? ': ' + r.ai.answers[a.check] : '' }}</StateLine
          >
          <StateLine
            v-for="f in r.findings.filter((f) => f.decision === 'keep')"
            :key="f.id"
            tone="neutral"
            >Kept as is: {{ reasonFor(f, r) }}</StateLine
          >
        </AppCard>
        <ReturnedChanges
          v-else-if="revising"
          :review="r"
          :base="base"
          :pending="busy"
          @edit="edit"
        />
        <ReviewChecklist
          v-else-if="!['ai_running', 'withdrawn'].includes(r.state)"
          :review="r"
          :can-review="canReview"
          :busy="busy"
          :revising="false"
          @edit="edit"
        />
        <AppCard
          v-if="r.reviewer && (author || r.mine) && r.state !== 'withdrawn'"
          title="Discussion"
        >
          <div v-for="(m, i) in r.messages" :key="i">
            <b>{{ m.name }}</b> <span class="muted">{{ showMoment(m.at) }}</span>
            <p>{{ m.message }}</p>
          </div>
          <FormField v-slot="{ field }" :label="'Reply to ' + (author ? r.reviewer : r.author)">
            <textarea v-model="message" v-bind="field" />
          </FormField>
          <button
            class="button"
            :disabled="busy || !message.trim()"
            @click="edit({ path: '/messages', body: { message }, success: () => (message = '') })"
          >
            Reply
          </button>
        </AppCard>
      </div>
    </div>
  </template>
</template>
