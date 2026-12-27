<script setup lang="ts">
import { computed, ref } from 'vue';
import { checks, type ReviewDetail, type ReviewCheck } from '@goblet/api/reviews';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import ChangeForm from './ChangeForm.vue';
import { checkNumber, guidance, requested, titles, type Edit } from './review';
const props = defineProps<{ review: ReviewDetail; canReview: boolean; busy: boolean }>();
const emit = defineEmits<{ edit: [edit: Edit] }>();
const editing = ref('');
const error = ref('');
const count = computed(() => requested(props.review).length);
const left = computed(() => props.review.undecided.length);
const answer = (key: ReviewCheck) => props.review.answers.find((a) => a.check === key);
const choices = (name: string) => [
  { value: 'keep', name },
  { value: 'change', name: 'Request change' },
];
function choose(value: string, key: string, path: string) {
  error.value = '';
  if (value === 'change') {
    editing.value = key;
    return;
  }
  editing.value = '';
  emit('edit', { method: 'PUT', path, body: { decision: 'keep' } });
}
function finish() {
  for (const key of checks) {
    const item = 'item ' + String(checkNumber(key)) + ' · ' + titles[key];
    if (!answer(key)) {
      error.value = 'Complete ' + item + ' first.';
      return;
    }
    const missing = props.review.findings.find((f) => f.check === key && !f.decision);
    if (missing) {
      error.value = 'Decide on ' + item + ' · ' + missing.reason;
      return;
    }
  }
  if (editing.value) {
    error.value = 'Save or cancel the requested change first.';
    return;
  }
  emit('edit', { path: '/finish' });
}
function close() {
  editing.value = '';
  error.value = '';
}
</script>
<template>
  <AppCard title="Review checklist">
    <template #aside
      ><span v-if="review.ai"
        >{{ review.ai.model }} · {{ review.ai.durationMs / 1000 }} seconds ·
        {{ review.ai.costUsd === null ? 'Cost unknown' : '$' + String(review.ai.costUsd) }}</span
      ></template
    >
    <AppNote v-if="review.mode === 'human_only'">AI has not looked at this task.</AppNote>
    <ol class="rows" :inert="busy">
      <li v-for="key in checks" :key="key" class="stack" role="group" :aria-label="titles[key]">
        <h3>{{ checkNumber(key) }}. {{ titles[key] }}</h3>
        <p>{{ review.ai?.answers?.[key] ?? guidance[key] }}</p>
        <StateBadge v-if="answer(key)?.fromVersion" tone="good"
          >Approved in version {{ answer(key)?.fromVersion }}</StateBadge
        >
        <template v-else-if="canReview">
          <ChoiceButtons
            :choices="choices('Approve')"
            :chosen="editing === key ? 'change' : answer(key)?.decision"
            @choose="choose($event, key, '/answers/' + key)"
          />
          <ChangeForm
            v-if="editing === key"
            :busy="busy"
            :check="key"
            @close="close"
            @edit="emit('edit', $event)"
          />
        </template>
        <p v-if="answer(key)?.decision === 'change'">{{ answer(key)?.reason }}</p>
        <div
          v-for="f in review.findings.filter((f) => f.check === key)"
          :key="f.id"
          class="stack"
          role="group"
          :aria-label="f.reason"
        >
          <AppNote :tone="f.decision === 'keep' ? 'neutral' : 'warn'"
            ><b>{{ f.source === 'ai' ? 'AI' : f.source }}</b> · {{ f.reason }}</AppNote
          >
          <p v-if="f.suggestion" class="quoted">
            Suggested · {{ f.suggestion.old }} → {{ f.suggestion.new || 'Remove' }}
          </p>
          <template v-if="canReview">
            <ChoiceButtons
              :choices="choices('Keep as is')"
              :chosen="editing === f.id ? 'change' : (f.decision ?? undefined)"
              @choose="choose($event, f.id, '/findings/' + f.id)"
            />
            <ChangeForm
              v-if="editing === f.id"
              :check="key"
              :finding="f"
              :busy="busy"
              @close="close"
              @edit="emit('edit', $event)"
            />
          </template>
          <p v-else-if="f.decision">{{ f.decision }} · {{ f.decisionReason ?? f.reason }}</p>
        </div>
      </li>
    </ol>
    <template v-if="canReview">
      <button class="link" @click="editing = 'add'">Add issue</button>
      <ChangeForm
        v-if="editing === 'add'"
        :busy="busy"
        @close="close"
        @edit="emit('edit', $event)"
      />
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <div class="split">
        <span role="status">{{ left }} {{ left === 1 ? 'decision' : 'decisions' }} remaining</span>
        <button class="button primary" :disabled="busy" @click="finish">
          {{
            left
              ? 'Complete review'
              : count
                ? 'Return with ' + count + (count === 1 ? ' change' : ' changes')
                : 'Accept version ' + review.number
          }}
        </button>
      </div>
    </template>
  </AppCard>
</template>
