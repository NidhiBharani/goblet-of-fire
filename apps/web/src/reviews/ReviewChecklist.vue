<script setup lang="ts">
import { computed, ref } from 'vue';
import { checks, type ReviewDetail, type ReviewCheck } from '@goblet/api/reviews';
import AppCard from '../ui/AppCard.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import ErrorNote from '../ui/ErrorNote.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import ChangeForm from './ChangeForm.vue';
import ValueChange from '../ui/ValueChange.vue';
import { showCost, showDuration } from '../trials/trace-figures';
import {
  checkNumber,
  decisions,
  guidance,
  reasonFor,
  requested,
  sources,
  titles,
  type Edit,
} from './review';
const props = defineProps<{
  review: ReviewDetail;
  canReview: boolean;
  busy: boolean;
  /** The changes are worked on beside this list, so it does not repeat them. */
  revising: boolean;
}>();
const emit = defineEmits<{ edit: [edit: Edit] }>();
const editing = ref('');
const error = ref('');
const count = computed(() => requested(props.review).length);
const left = computed(() => props.review.undecided.length);
const answer = (key: ReviewCheck) => props.review.answers.find((a) => a.check === key);
const findings = (key: ReviewCheck) => props.review.findings.filter((f) => f.check === key);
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
    const item = 'item ' + String(checkNumber(key)) + ', ' + titles[key];
    if (!answer(key)) {
      error.value = 'Complete ' + item + ' first.';
      return;
    }
    const missing = props.review.findings.find((f) => f.check === key && !f.decision);
    if (missing) {
      error.value = 'Decide on ' + item + ': ' + reasonFor(missing, props.review);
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
    <template v-if="review.ai" #aside
      >{{ review.ai.model }}, {{ showDuration(review.ai.durationMs) }},
      {{ review.ai.costUsd === null ? 'cost unknown' : showCost(review.ai.costUsd) }}</template
    >
    <p v-if="review.mode === 'human_only'" class="muted">AI has not looked at this task.</p>
    <ol class="rows" :inert="busy">
      <li v-for="key in checks" :key="key" class="stack" role="group" :aria-label="titles[key]">
        <h3>{{ checkNumber(key) }}. {{ titles[key] }}</h3>
        <StateLine v-if="answer(key)?.fromVersion" tone="good"
          >Approved in version {{ answer(key)?.fromVersion }}. This part has not changed.</StateLine
        >
        <StateLine v-else-if="review.ai?.answers && !findings(key).length" tone="good">{{
          review.ai.answers[key]
        }}</StateLine>
        <p v-else class="muted">{{ review.ai?.answers?.[key] ?? guidance[key] }}</p>
        <div
          v-for="f in findings(key)"
          :key="f.id"
          class="stack finding"
          role="group"
          :aria-label="f.reason"
        >
          <StateLine
            :tone="f.decision === 'keep' || f.decision === 'dismiss' ? 'neutral' : 'warn'"
            :state="sources[f.source]"
            >{{ reasonFor(f, review) }}</StateLine
          >
          <p v-if="f.suggestion && !revising" class="under">
            <span class="muted">Suggested: </span>
            <ValueChange :before="f.suggestion.old" :after="f.suggestion.new || null" />
          </p>
          <template v-if="canReview">
            <ChoiceButtons
              class="under"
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
          <p v-else-if="f.decision" class="under muted">
            {{ decisions[f.decision]
            }}{{
              f.decisionReason && f.decisionReason !== f.reason ? ': ' + f.decisionReason : '.'
            }}
          </p>
        </div>
        <template v-if="canReview && !answer(key)?.fromVersion">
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
        <StateLine v-if="answer(key)?.decision === 'change'" tone="warn" state="Change requested">{{
          answer(key)?.reason
        }}</StateLine>
      </li>
    </ol>
    <template v-if="canReview">
      <button v-if="editing !== 'add'" class="link" @click="editing = 'add'">Add issue</button>
      <ChangeForm v-else :busy="busy" @close="close" @edit="emit('edit', $event)" />
    </template>
  </AppCard>
  <AppCard v-if="canReview">
    <ErrorNote v-if="error">{{ error }}</ErrorNote>
    <div class="split">
      <span role="status">{{
        left ? counted(left, 'decision') + ' remaining' : 'Every item is decided'
      }}</span>
      <button class="button primary" :disabled="busy" @click="finish">
        {{
          left
            ? 'Complete review'
            : count
              ? 'Return with ' + counted(count, 'change')
              : 'Accept version ' + review.number
        }}
      </button>
    </div>
  </AppCard>
</template>

<style scoped>
.rows > li {
  padding: 12px 0;
}

.rows > li:first-child {
  padding-top: 0;
}

.finding {
  gap: 6px;
}

/* In line with the words beside the icon. */
.under {
  margin-left: 21px;
}
</style>
