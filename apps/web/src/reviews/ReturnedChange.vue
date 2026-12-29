<script setup lang="ts">
import { ref } from 'vue';
import type { ReviewDetail } from '@goblet/api/reviews';
import FormField from '../ui/FormField.vue';
import StateLine from '../ui/StateLine.vue';
import { inWords } from '../ui/words';
import type { RequestedChange } from './review';

/** One requested change: the old text beside the one to use, and what the author can do with it. */
const props = defineProps<{
  change: RequestedChange;
  review: ReviewDetail;
  /** Its text in the private draft, once it is there. */
  applied: string | undefined;
  /** What the author typed instead of the suggestion. */
  edited: string | undefined;
  /** The text another change already put in place of the same words, and which change that was. */
  taken: { number: number; text: string } | undefined;
  /** The private draft is based on this version, or there is none yet. */
  canApply: boolean;
  /** No other change is left. */
  last: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ write: [text: string]; apply: []; dismiss: [reason: string] }>();
const dismissing = ref(false);
const reason = ref('');
function write(event: Event) {
  if (event.target instanceof HTMLTextAreaElement) emit('write', event.target.value);
}
function dismiss() {
  emit('dismiss', reason.value);
}
const next = props.review.number + 1;
</script>

<template>
  <div v-if="change.suggestion" class="fields">
    <div class="field">
      <span class="label"
        >Version {{ review.number }}, {{ inWords(change.suggestion.part).toLowerCase() }}</span
      >
      <p class="quoted">{{ change.suggestion.old || 'None' }}</p>
    </div>
    <FormField v-slot="{ field }" :label="'Suggested text for version ' + next">
      <textarea
        v-bind="field"
        :disabled="busy || applied !== undefined"
        :value="edited ?? applied ?? change.suggestion.new"
        @input="write"
      />
    </FormField>
  </div>
  <StateLine v-if="applied !== undefined" tone="good">Applied to the private draft.</StateLine>
  <template v-else>
    <StateLine v-if="taken" tone="warn" state="Not applied"
      >Change {{ taken.number }} already put “{{ taken.text }}” in place of the same words. Applying
      this change puts its text there instead.</StateLine
    >
    <div class="page-actions">
      <button
        v-if="change.suggestion && canApply"
        class="button"
        :disabled="busy"
        @click="emit('apply')"
      >
        Apply change
      </button>
      <button
        v-if="review.mode === 'ai_only' && !review.ai?.submittedBy"
        class="button"
        :disabled="busy"
        @click="
          dismissing = true;
          reason = '';
        "
      >
        Dismiss issue
      </button>
    </div>
    <form v-if="dismissing" class="stack" @submit.prevent="dismiss">
      <FormField
        v-slot="{ field }"
        label="Reason for dismissal"
        hint="This reason appears with the issue on results."
      >
        <textarea v-bind="field" v-model="reason" required />
      </FormField>
      <button class="button" :disabled="busy || !reason.trim()">
        {{ last ? 'Dismiss and accept' : 'Confirm dismissal' }}
      </button>
    </form>
  </template>
</template>

<style scoped>
.fields {
  --field-width: 180px;
}
</style>
