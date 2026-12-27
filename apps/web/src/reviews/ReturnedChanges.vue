<script setup lang="ts">
import { computed, ref } from 'vue';
import SubmittedVersion from './SubmittedVersion.vue';
import { z } from 'zod';
import type { ReviewDetail } from '@goblet/api/reviews';
import { taskVersionSchema } from '@goblet/api/task';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import { requested, titles, type Edit } from './review';
const props = defineProps<{ review: ReviewDetail; base: string; pending: boolean }>();
const emit = defineEmits<{ edit: [edit: Edit] }>();
const submitted = ref('');
const changes = computed(() => requested(props.review));
const edits = ref<Record<string, string>>({});
const applied = ref<string[]>([]);
const dismissing = ref('');
const reason = ref('');
const { busy, run, failure } = useAction();
function editText(path: string, event: Event) {
  if (event.target instanceof HTMLTextAreaElement) edits.value[path] = event.target.value;
}
function apply(path: string) {
  return run(async () => {
    await callApi('POST', props.base + '/reviews/' + props.review.id + path + '/apply', {
      body: { replacement: edits.value[path] },
      answer: z.object({ taskId: z.string() }),
    });
    applied.value.push(path);
  });
}
function submit() {
  return run(async () => {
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
      <template v-if="change.suggestion">
        <b>Version {{ review.number }} · {{ change.suggestion.part }}</b>
        <p class="quoted">{{ change.suggestion.old || 'None' }}</p>
        <FormField v-slot="{ field }" :label="'Suggested text for version ' + (review.number + 1)">
          <textarea
            v-bind="field"
            :disabled="applied.includes(change.path)"
            :value="edits[change.path] ?? change.suggestion.new"
            @input="editText(change.path, $event)"
          />
        </FormField>
      </template>
      <AppNote v-if="applied.includes(change.path)" tone="good"
        >Applied to the private draft.</AppNote
      >
      <div v-else class="page-actions">
        <button
          v-if="change.suggestion"
          class="button"
          :disabled="busy || pending"
          @click="apply(change.path)"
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
        v-if="dismissing === change.path && !applied.includes(change.path)"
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
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <RouterLink class="link" :to="base + '/tasks/' + review.taskId + '/edit'"
          >Edit draft</RouterLink
        >
        <button
          class="button primary"
          :disabled="busy || pending || !applied.length"
          @click="submit"
        >
          Submit version {{ review.number + 1 }}
        </button>
      </div>
    </AppCard></template
  >
</template>
