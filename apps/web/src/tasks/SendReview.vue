<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import type { TaskVersionAnswer } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import { useSession } from '../access/session';
import ErrorNote from '../ui/ErrorNote.vue';
import { summarySchema as summary } from '@goblet/api/reviews';
import { modes } from './modes';
const props = defineProps<{ base: string; task: TaskVersionAnswer }>();
const emit = defineEmits<{ changed: [] }>();
const session = useSession();
const human = computed(() => props.task.reviewMode !== 'ai_only');
const { data: people, failure: peopleError } = useAnswer(
  () => props.base + '/tasks/' + props.task.taskId + '/reviewers?versionId=' + props.task.versionId,
  z.object({
    reviewers: z.array(z.object({ id: z.string(), name: z.string() })),
    message: z.string().nullable(),
  }),
);
const {
  data: list,
  readAgain,
  failure: reviewError,
} = useAnswer(
  () => props.base + '/reviews',
  summary.array(),
  (rows) => (rows?.some((r) => r.state === 'ai_running') ? 2000 : false),
);
const active = computed(() => list.value?.find((r) => r.versionId === props.task.versionId));
const reviewer = ref('');
const { run, busy, failure, notice } = useAction();
function act(action: 'send' | 'withdraw' | 'reviewer') {
  return run(async () => {
    const url =
      action === 'send'
        ? '/task-versions/' + props.task.versionId + '/reviews'
        : '/reviews/' + (active.value?.id ?? '') + '/' + action;
    await callApi(action === 'reviewer' ? 'PUT' : 'POST', props.base + url, {
      answer: summary,
      body: action === 'withdraw' ? undefined : { reviewerId: reviewer.value || null },
    });
    reviewer.value = '';
    await readAgain();
    emit('changed');
    return action === 'withdraw'
      ? 'Review withdrawn.'
      : action === 'send'
        ? 'Sent for review.'
        : 'Reviewer changed.';
  });
}
</script>
<template>
  <AppCard>
    <h2>Review · Version {{ task.number }} · {{ modes[task.reviewMode] }}</h2>
    <p v-if="active">{{ active.state.replaceAll('_', ' ') }} · {{ active.reviewer ?? 'AI' }}</p>
    <template v-if="human">
      <label
        >Reviewer
        <select v-model="reviewer" class="input">
          <option value="">Choose a reviewer</option>
          <option
            v-for="p in people?.reviewers.filter(
              (p) => p.id !== session?.account.id && p.id !== active?.reviewerId,
            )"
            :key="p.id"
            :value="p.id"
          >
            {{ p.name }}
          </option>
        </select></label
      >
      <p class="muted">
        {{ people?.message ?? 'Anyone who edited this version cannot review it.' }}
      </p>
    </template>
    <div class="page-actions">
      <button
        v-if="(!active && task.state === 'draft') || active?.state === 'ai_failed'"
        class="button primary"
        :disabled="busy || !list || (human && !reviewer && active?.state !== 'ai_failed')"
        @click="act('send')"
      >
        {{ active?.state === 'ai_failed' ? 'Retry AI review' : 'Send for review' }}
      </button>
      <button
        v-if="active && human"
        class="button"
        :disabled="busy || !reviewer"
        @click="act('reviewer')"
      >
        Change reviewer
      </button>
      <button v-if="active" class="button" :disabled="busy" @click="act('withdraw')">
        Withdraw
      </button>
    </div>
    <ErrorNote v-if="failure || reviewError || peopleError">{{
      failure || reviewError || peopleError
    }}</ErrorNote>
    <p v-if="notice" role="status">{{ notice }}</p>
  </AppCard>
</template>
