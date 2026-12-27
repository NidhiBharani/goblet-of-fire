<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { reviewDetailSchema } from '@goblet/api/reviews';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import { modes } from '../tasks/modes';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import PageHead from '../ui/PageHead.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import ReviewTask from './ReviewTask.vue';
import ReviewChecklist from './ReviewChecklist.vue';
import ReturnedChanges from './ReturnedChanges.vue';
import { titles, type Edit } from './review';
const props = defineProps<{ projectId: string; reviewId: string }>();
const session = useSession();
const base = computed(() => '/projects/' + props.projectId);
const path = () => base.value + '/reviews/' + props.reviewId;
const {
  data: r,
  failure: readError,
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
  () => manage.value && r.value?.outcome === 'changes_requested' && r.value.mode !== 'ai_only',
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
  <ErrorNote v-if="readError">{{ readError }}</ErrorNote>
  <LoadingState v-else-if="!r" />
  <template v-else>
    <PageHead :title="r.name">
      <template #breadcrumb
        ><RouterLink :to="base + '/tasks/' + r.versionId">{{ r.key }}</RouterLink> /
        Review</template
      >
      <StateBadge
        :tone="
          r.outcome === 'accepted' ? 'good' : r.outcome === 'changes_requested' ? 'warn' : 'neutral'
        "
        >{{ (r.outcome ?? r.state).replaceAll('_', ' ') }}</StateBadge
      >
      <span class="muted"
        >Version {{ r.number }} · {{ modes[r.mode] }} · {{ r.author }} ·
        {{ new Date(r.assignedAt).toLocaleString() }}</span
      >
      <template #actions
        ><div class="page-actions">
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
            v-if="manage && !['finished', 'withdrawn'].includes(r.state)"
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
    <AppNote v-if="r.state === 'declined'"
      >Declined · {{ r.declineReason }}. Choose another reviewer on the task.</AppNote
    >
    <AppNote v-if="r.state === 'ai_failed'" tone="bad"
      >AI review failed. This version has not been accepted.</AppNote
    >
    <AppNote v-if="r.state === 'ai_running'">AI review in progress.</AppNote>
    <AppNote v-if="r.outcome === 'accepted'" tone="good"
      >Version {{ r.number }} accepted · {{ r.review.label }}
      <p v-for="(d, i) in r.review.dismissed" :key="i">{{ d.finding }} · {{ d.reason }}</p></AppNote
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
    <AppNote v-if="r.answersHidden">The reference solution and review details are hidden.</AppNote>
    <div v-else :key="reviewId" class="columns even">
      <div class="column">
        <ReturnedChanges v-if="returned" :review="r" :base="base" :pending="busy" @edit="edit" />
        <ReviewTask v-else :review="r" :base="base" />
      </div>
      <div class="column">
        <AppCard v-if="returned" title="Accepted">
          <p v-for="a in r.answers.filter((a) => a.decision === 'keep')" :key="a.check">
            {{ titles[a.check] }} · {{ r.ai?.answers?.[a.check] ?? 'Approved by ' + r.reviewer }}
          </p>
          <p v-for="f in r.findings.filter((f) => f.decision === 'keep')" :key="f.id">
            {{ f.reason }} · Keep as is
          </p>
        </AppCard>
        <ReviewChecklist
          v-else-if="!['ai_running', 'withdrawn'].includes(r.state)"
          :review="r"
          :can-review="canReview"
          :busy="busy"
          @edit="edit"
        />
        <ReturnedChanges
          v-if="manage && r.mode === 'ai_only' && r.outcome === 'changes_requested'"
          :review="r"
          :base="base"
          :pending="busy"
          @edit="edit"
        />
        <AppCard
          v-if="r.reviewer && (author || r.mine) && r.state !== 'withdrawn'"
          title="Discussion"
        >
          <p v-for="(m, i) in r.messages" :key="i">
            <b>{{ m.name }}</b> · {{ new Date(m.at).toLocaleString() }}<br />{{ m.message }}
          </p>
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
