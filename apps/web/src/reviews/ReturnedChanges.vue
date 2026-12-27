<script setup lang="ts">
import { computed, ref } from 'vue';
import SubmittedVersion from './SubmittedVersion.vue';
import { z } from 'zod';
import type { ReviewDetail } from '@goblet/api/reviews';
import { privateDraftSchema, taskVersionSchema, type TaskDraftAnswer } from '@goblet/api/task';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import { requested, titles, type Edit } from './review';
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
// Read back a text replacement only when its surrounding text still matches.
function replacement(before: unknown, after: unknown, old: string): string | undefined {
  if (typeof before === 'string' && typeof after === 'string' && old && before !== after) {
    const at = before.indexOf(old);
    if (at < 0) return;
    const prefix = before.slice(0, at),
      suffix = before.slice(at + old.length);
    if (
      after.startsWith(prefix) &&
      after.endsWith(suffix) &&
      after.length >= prefix.length + suffix.length
    )
      return after.slice(prefix.length, after.length - suffix.length);
  }
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const saved = new Map<string, unknown>(Object.entries(after));
    for (const [key, value] of Object.entries(before)) {
      const text = replacement(value, saved.get(key), old);
      if (text !== undefined) return text;
    }
  }
  return undefined;
}
const applied = computed(() => {
  const result = new Map<string, string>();
  const task = props.review.task;
  if (!task || !matching.value || !draft.value) return result;
  const saved = draft.value.content;
  for (const { path, suggestion: s } of changes.value) {
    if (!s) continue;
    const keys =
      s.part === 'question'
        ? (['sessions', 'startingFiles', 'networkPolicy', 'allowedDomains', 'limits'] as const)
        : s.part === 'criteria'
          ? (['criteria', 'passMark', 'scoring'] as const)
          : [s.part];
    for (const key of keys) {
      const text = replacement(task[key], saved[key], s.old);
      if (text !== undefined) {
        result.set(path, text);
        break;
      }
    }
  }
  return result;
});

const dismissing = ref('');
const reason = ref('');
const { busy, run, failure } = useAction();
function editText(path: string, event: Event) {
  if (event.target instanceof HTMLTextAreaElement) edits.value[path] = event.target.value;
}
async function readDraft() {
  try {
    draft.value = await callApi('GET', taskPath + '/draft', { answer: privateDraftSchema });
  } catch (error) {
    if (!(error instanceof Refusal && error.status === 404)) throw error;
    draft.value = undefined;
  }
}
void run(readDraft);
async function apply(path: string) {
  draft.value = await callApi(
    'POST',
    props.base + '/reviews/' + props.review.id + path + '/apply',
    {
      body: { replacement: edits.value[path] },
      answer: privateDraftSchema,
    },
  );
  edits.value[path] = undefined;
}
async function saveEdits() {
  for (const change of dirty.value) await apply(change.path);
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
    await callApi('POST', props.base + '/task-versions/' + saved.versionId + '/validation', {
      answer: z.object({ state: z.string() }),
    });
    submitted.value = saved.versionId;
  });
}
</script>
<template>
  <SubmittedVersion
    v-if="submitted"
    :base="base"
    :version-id="submitted"
    :reviewer-id="review.reviewerId"
  />
  <template v-else>
    <AppCard
      v-for="(change, i) in changes"
      :key="change.path"
      :title="i + 1 + '. ' + titles[change.check]"
    >
      <p>{{ change.reason }}</p>
      <div v-if="change.suggestion" class="fields">
        <div class="field">
          <span class="label"
            >Version {{ review.number }}, {{ inWords(change.suggestion.part).toLowerCase() }}</span
          >
          <p class="quoted">{{ change.suggestion.old || 'None' }}</p>
        </div>
        <FormField v-slot="{ field }" :label="'Suggested text for version ' + (review.number + 1)">
          <textarea
            v-bind="field"
            :disabled="busy || pending || applied.has(change.path)"
            :value="edits[change.path] ?? applied.get(change.path) ?? change.suggestion.new"
            @input="editText(change.path, $event)"
          />
        </FormField>
      </div>
      <StateLine v-if="applied.has(change.path)" tone="good"
        >Applied to the private draft.</StateLine
      >
      <div v-else class="page-actions">
        <button
          v-if="change.suggestion && !different"
          class="button"
          :disabled="busy || pending"
          @click="run(() => apply(change.path))"
        >
          Apply change
        </button>
        <button
          v-if="review.mode === 'ai_only'"
          class="button"
          :disabled="busy || pending"
          @click="
            dismissing = change.path;
            reason = '';
          "
        >
          Dismiss issue
        </button>
      </div>
      <form
        v-if="dismissing === change.path && !applied.has(change.path)"
        class="stack"
        @submit.prevent="emit('edit', { path: change.path + '/dismiss', body: { reason } })"
      >
        <FormField
          v-slot="{ field }"
          label="Reason for dismissal"
          hint="This reason appears with the issue on results."
        >
          <textarea v-bind="field" v-model="reason" required />
        </FormField>
        <button class="button" :disabled="busy || pending || !reason.trim()">
          {{ changes.length === 1 ? 'Dismiss and accept' : 'Confirm dismissal' }}
        </button>
      </form>
    </AppCard>
    <AppCard title="Next version">
      <p>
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
          Submit version {{ review.number + 1 }}
        </button>
      </div>
    </AppCard></template
  >
</template>

<style scoped>
.fields {
  --field-width: 200px;
}
</style>
