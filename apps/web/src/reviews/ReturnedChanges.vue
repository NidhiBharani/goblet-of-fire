<script setup lang="ts">
import { computed, ref } from 'vue';
import SubmittedVersion from './SubmittedVersion.vue';
import { z } from 'zod';
import type { AppliedChange, ReviewDetail } from '@goblet/api/reviews';
import { privateDraftSchema, taskVersionSchema, type TaskDraftAnswer } from '@goblet/api/task';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateLine from '../ui/StateLine.vue';
import ReturnedChange from './ReturnedChange.vue';
import ReviewChecklist from './ReviewChecklist.vue';
import { appliedTexts } from './applied-changes';
import { requested, titles, type Edit, type RequestedChange } from './review';
/** What the author does with a review that asks for changes. In AI only each change stands in the checklist. */
const props = defineProps<{ review: ReviewDetail; base: string; pending: boolean }>();
const emit = defineEmits<{ edit: [edit: Edit] }>();
const submitted = ref('');
const changes = computed(() => requested(props.review));
const edits = ref<Record<string, string | undefined>>({});
const draft = ref<TaskDraftAnswer>();
const matching = computed(() => draft.value?.basedOnVersionId === props.review.versionId);
const different = computed(() => !!draft.value && !matching.value);
const dirty = computed(() => changes.value.filter((c) => edits.value[c.path] !== undefined));
const taskPath = props.base + '/tasks/' + props.review.taskId;
/** What was applied here since the review was read, after what it says was applied before. */
const appliedNow = ref<AppliedChange[]>([]);
const record = computed(() => [...props.review.applied, ...appliedNow.value]);
const applied = computed(() =>
  matching.value && draft.value
    ? appliedTexts(props.review.task, draft.value.content, changes.value, record.value)
    : new Map<string, string>(),
);
/** Another change that has its text in the draft where this one wants its own. */
function takenBy({ path, suggestion }: RequestedChange) {
  const i = changes.value.findIndex(
    (c) =>
      c.path !== path &&
      applied.value.has(c.path) &&
      c.suggestion?.part === suggestion?.part &&
      c.suggestion?.old === suggestion?.old,
  );
  const text = applied.value.get(changes.value[i]?.path ?? '');
  return text === undefined ? undefined : { number: i + 1, text };
}
/** Everything one change needs, wherever it is shown. */
function bound(change: RequestedChange) {
  return {
    change,
    review: props.review,
    applied: applied.value.get(change.path),
    edited: edits.value[change.path],
    taken: takenBy(change),
    canApply: !different.value,
    last: changes.value.length === 1,
    busy: busy.value || props.pending,
    onWrite: (text: string) => (edits.value[change.path] = text),
    onApply: () => run(() => apply(change)),
    onDismiss: (reason: string) => {
      emit('edit', { path: change.path + '/dismiss', body: { reason } });
    },
  };
}
const ofFinding = (id: string) => changes.value.filter((c) => c.path === '/findings/' + id);

const { busy, run, failure } = useAction();
async function readDraft() {
  try {
    draft.value = await callApi('GET', taskPath + '/draft', { answer: privateDraftSchema });
  } catch (error) {
    if (!(error instanceof Refusal && error.status === 404)) throw error;
    draft.value = undefined;
  }
}
void run(readDraft);
async function apply({ path, suggestion }: RequestedChange) {
  if (!suggestion) return;
  const text = edits.value[path] ?? suggestion.new;
  draft.value = await callApi(
    'POST',
    props.base + '/reviews/' + props.review.id + path + '/apply',
    {
      body: { replacement: text },
      answer: privateDraftSchema,
    },
  );
  appliedNow.value.push({ path, part: suggestion.part, old: suggestion.old, new: text });
  edits.value[path] = undefined;
}
async function saveEdits() {
  for (const change of dirty.value) await apply(change);
}
function submit() {
  return run(async () => {
    await saveEdits();
    await readDraft();
    if (!matching.value)
      throw new Refusal(409, 'Save a draft based on the reviewed version first.', undefined);
    const { taskId, number, versionId } = props.review;
    const saved = await callApi('POST', props.base + '/tasks/' + taskId + '/versions', {
      body: {
        note: 'Changes requested in review of version ' + String(number),
        basedOnVersionId: versionId,
      },
      answer: taskVersionSchema,
    });
    if (props.review.ai?.submittedBy) {
      submitted.value = saved.versionId;
      return;
    }
    await callApi('POST', props.base + '/task-versions/' + saved.versionId + '/validation', {
      answer: z.object({ state: z.string() }),
    });
    submitted.value = saved.versionId;
  });
}
</script>
<template>
  <ReviewChecklist
    v-if="review.mode === 'ai_only' && !review.ai?.submittedBy"
    :review="review"
    :can-review="false"
    :busy="pending"
    :revising="!submitted"
  >
    <template #change="{ finding }">
      <ReturnedChange v-for="c in ofFinding(finding.id)" :key="c.path" v-bind="bound(c)" />
    </template>
  </ReviewChecklist>
  <AppCard v-if="submitted && review.ai?.submittedBy" title="Version saved">
    <RouterLink class="link" :to="base + '/tasks/' + submitted">Open the new version</RouterLink>
    to validate it before acceptance.
  </AppCard>
  <SubmittedVersion
    v-else-if="submitted"
    :base="base"
    :version-id="submitted"
    :reviewer-id="review.reviewerId"
  />
  <template v-else>
    <template v-if="review.mode !== 'ai_only' || review.ai?.submittedBy">
      <AppCard
        v-for="(change, i) in changes"
        :key="change.path"
        :title="i + 1 + '. ' + titles[change.check]"
      >
        <p>{{ change.reason }}</p>
        <ReturnedChange v-bind="bound(change)" />
      </AppCard>
    </template>
    <AppCard title="Next version">
      <p v-if="review.ai?.submittedBy">
        Apply the changes or edit the draft, then save a new version for the Oracle to review.
      </p>
      <p v-else>
        Apply changes to the private draft or edit it directly. Submit to save, validate and send
        the new version to {{ review.reviewer ?? 'the AI reviewer' }}.
      </p>
      <AppNote v-if="different" tone="warn"
        >The private draft is based on a different version.</AppNote
      >
      <StateLine v-else-if="matching" tone="good"
        >The private draft is based on version {{ review.number }}.</StateLine
      >
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <RouterLink class="link" :to="base + '/tasks/' + review.taskId + '/edit'"
          >Edit draft</RouterLink
        >
        <button
          class="button"
          :disabled="busy || pending || different || !dirty.length"
          @click="run(saveEdits)"
        >
          Save draft
        </button>
        <button
          class="button primary"
          :disabled="busy || pending || different || (!matching && !dirty.length)"
          @click="submit"
        >
          {{ review.ai?.submittedBy ? 'Save' : 'Submit' }} version {{ review.number + 1 }}
        </button>
      </div>
    </AppCard></template
  >
</template>
