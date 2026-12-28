<script setup lang="ts">
import { summarySchema as summary } from '@goblet/api/reviews';
import type { TaskVersionAnswer } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import PersonName from '../ui/PersonName.vue';
import { reviewState } from './states';
import StateTag from './StateTag.vue';

/** Sends a version to its review, changes who reviews it, or takes it back. */
const props = defineProps<{ base: string; task: TaskVersionAnswer }>();
const emit = defineEmits<{ changed: [] }>();
const session = useSession();
const human = computed(() => props.task.reviewMode !== 'ai_only');
const {
  data: people,
  failure: peopleError,
  retry,
} = useAnswer(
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
  retry: retryList,
} = useAnswer(
  () => props.base + '/reviews',
  summary.array(),
  (rows) => (rows?.some((r) => r.state === 'ai_running') ? 2000 : false),
);
const active = computed(() => list.value?.find((r) => r.versionId === props.task.versionId));
const failed = computed(() => active.value?.state === 'ai_failed');
const choices = computed(() =>
  people.value?.reviewers.filter(
    ({ id }) => id !== session.value?.account.id && id !== active.value?.reviewerId,
  ),
);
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
  <div v-if="active" class="page-actions">
    <StateTag :state="reviewState(active)" />
    <PersonName v-if="active.reviewer" :name="active.reviewer" />
  </div>
  <FormField
    v-if="human"
    v-slot="{ field }"
    label="Reviewer"
    :hint="people?.message ?? 'Anyone who edited this version cannot review it.'"
  >
    <select v-bind="field" v-model="reviewer">
      <option value="">{{ active ? 'Choose another reviewer' : 'Choose a reviewer' }}</option>
      <option v-for="p in choices" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
  </FormField>
  <div class="page-actions">
    <button
      v-if="(!active && task.state === 'draft') || failed"
      class="button primary"
      :disabled="busy || !list || (human && !reviewer && !failed)"
      @click="act('send')"
    >
      {{ failed ? 'Retry AI review' : 'Send for review' }}
    </button>
    <button
      v-if="active && human"
      class="button"
      :disabled="busy || !reviewer"
      @click="act('reviewer')"
    >
      Change reviewer
    </button>
    <button v-if="active" class="button" :disabled="busy" @click="act('withdraw')">Withdraw</button>
  </div>
  <ErrorNote v-if="reviewError || peopleError" :retry="[retry, retryList]">{{
    reviewError || peopleError
  }}</ErrorNote>
  <ActionNote :failure :notice />
</template>
