<script setup lang="ts">
import { computed, ref } from 'vue';
import { reviewTargets, type ReviewDetail } from '@goblet/api/reviews';
import FormField from '../ui/FormField.vue';
import type { Edit, Unlinked } from './review';

/** Links a criterion or grader to the words of the prompt, or of a file it names, that ask for it. */
const props = defineProps<{ review: ReviewDetail; about: Unlinked; busy: boolean }>();
const emit = defineEmits<{ edit: [edit: Edit]; close: [] }>();
const targets = computed(() =>
  props.review.task
    ? reviewTargets(props.review.task).map((t) => ({
        kind: t.kind,
        id: t.id,
        text: t.id.includes(' / ') ? t.id + ' · ' + t.words : t.words,
      }))
    : [],
);
const files = computed(() => {
  const task = props.review.task;
  if (!task) return [];
  const paths = new Set(
    [...task.startingFiles, ...task.steps.flatMap((s) => s.files)].map((f) => f.path),
  );
  return [...paths].filter((path) => task.steps.some((s) => s.prompt.includes(path)));
});
const chosen = ref(
  props.about.target
    ? targets.value.findIndex(
        ({ kind, id }) => kind === props.about.target?.kind && id === props.about.target.id,
      )
    : targets.value.length === 1
      ? 0
      : -1,
);
const file = ref(props.about.request?.file ?? '');
const words = ref(props.about.request?.words ?? '');
function save() {
  const target = targets.value[chosen.value];
  if (!target) return;
  emit('edit', {
    path: '/links',
    body: { kind: target.kind, id: target.id, file: file.value || null, words: words.value },
    success: () => {
      emit('close');
    },
  });
}
</script>

<template>
  <form class="stack" @submit.prevent="save">
    <FormField v-if="!about.target" v-slot="{ field }" label="Scored by">
      <select v-bind="field" v-model="chosen" required>
        <option :value="-1" disabled>Choose a criterion or grader</option>
        <option v-for="(t, i) in targets" :key="i" :value="i">{{ t.text }}</option>
      </select>
    </FormField>
    <FormField v-if="files.length" v-slot="{ field }" label="Where it is asked">
      <select v-bind="field" v-model="file">
        <option value="">Prompt</option>
        <option v-for="f in files" :key="f" :value="f">{{ f }}</option>
      </select>
    </FormField>
    <FormField
      v-slot="{ field }"
      label="Words that ask for it"
      :hint="'Copy the exact words from ' + (file || 'the prompt') + '.'"
    >
      <textarea v-bind="field" v-model="words" required />
    </FormField>
    <div class="page-actions">
      <button class="button primary" :disabled="busy || chosen < 0 || !words.trim()">
        Save link</button
      ><button type="button" class="button" @click="emit('close')">Cancel</button>
    </div>
  </form>
</template>

<style scoped>
form {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
}
</style>
