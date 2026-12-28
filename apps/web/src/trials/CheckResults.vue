<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import { computed } from 'vue';
import { checkTypeNames } from '../tasks/check-types';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';
import LongText from './LongText.vue';
import ResultBadge from './ResultBadge.vue';
import { showCount } from './trace-figures';
import { checkOutcomes } from './trial-results';
import TrialRubric from './TrialRubric.vue';

/** Why the trial passed or failed, for someone who did not write its task. */
const props = defineProps<{ trial: TrialAnswer; projectId: string }>();
const grading = computed(() => props.trial.grading);
const answer = computed(() => grading.value.answer);
const hasAnswer = computed(
  () =>
    answer.value !== undefined &&
    (!!answer.value.finalAnswer ||
      answer.value.files.length > 0 ||
      answer.value.removedFiles.length > 0 ||
      answer.value.goodReplies.length > 0),
);
/** Of the scoring the page shows. A recorded page from before it was kept has the attempt's alone. */
const reason = computed(() => {
  const { fault, reason = props.trial.attempts.at(-1)?.reason } = grading.value;
  return fault ?? reason;
});
/** What each attempt came to, when the result is about the attempts and not about the answer. */
const attempts = computed(() =>
  grading.value.attempts.length > 1 &&
  (props.trial.result?.startsWith('not_scored') || grading.value.fault)
    ? grading.value.attempts
    : [],
);
const figure = (value: number) => value.toLocaleString('en', { maximumFractionDigits: 1 });
</script>

<template>
  <AppCard title="Grader results">
    <p v-if="!trial.result" class="muted">
      {{ trial.state === 'cancelled' ? 'Cancelled without a result.' : 'Waiting for a result.' }}
    </p>
    <p v-else-if="reason">{{ reason }}</p>
    <div v-if="grading.checks.length" role="region" aria-label="Check results">
      <ul class="rows">
        <li v-for="(check, index) in grading.checks" :key="index" class="stack">
          <div class="split">
            <b>{{ check.name }}</b>
            <StateBadge :tone="checkOutcomes[check.outcome].tone">{{
              checkOutcomes[check.outcome].label
            }}</StateBadge>
          </div>
          <p>{{ check.message }}</p>
          <dl class="values">
            <dt>Type</dt>
            <dd>{{ checkTypeNames[check.type] }}</dd>
            <dt>Looked at</dt>
            <dd>{{ check.looked_at }}</dd>
            <dt>Expected</dt>
            <dd class="mono"><LongText :text="check.expected" /></dd>
            <dt>Found</dt>
            <dd v-if="check.found === null" class="muted">Nothing</dd>
            <dd v-else class="mono"><LongText :text="check.found" /></dd>
          </dl>
        </li>
      </ul>
    </div>
    <TrialRubric
      v-if="trial.grade?.rubric_result"
      :project-id
      :version-id="trial.scoredTaskVersionId ?? trial.task.versionId"
      :result="trial.grade.rubric_result"
      :model="trial.realModel"
    />
    <template v-else-if="grading.criteria.length">
      <h3>Rubric, {{ trial.realModel ? `judged by ${trial.realModel}` : 'judge not recorded' }}</h3>
      <ul class="rows">
        <li v-for="criterion in grading.criteria" :key="criterion.id" class="stack">
          <div class="split">
            <StateBadge
              :tone="criterion.met === undefined ? 'neutral' : criterion.met ? 'good' : 'bad'"
              >{{
                criterion.met === undefined ? 'Unmarked' : criterion.met ? 'Met' : 'Not met'
              }}</StateBadge
            >
            <span class="muted"
              >Weight {{ criterion.weight }}{{ criterion.required ? ', required' : '' }}</span
            >
          </div>
          <p>{{ criterion.text }}</p>
          <p v-if="criterion.reason" class="muted">{{ criterion.reason }}</p>
          <q v-if="criterion.quote" class="mono muted">{{ criterion.quote }}</q>
        </li>
      </ul>
    </template>
    <DataTable v-if="grading.rule.rule === 'weighted' && trial.grade?.parts.length">
      <thead>
        <tr>
          <th>Grader</th>
          <th class="number">Weight</th>
          <th class="number">Earned</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="part in trial.grade.parts" :key="part.name">
          <th scope="row">
            {{ part.name }} <span v-if="part.required" class="muted">required</span>
          </th>
          <td class="number">{{ figure(part.weight) }}</td>
          <td class="number">{{ figure(part.earned) }}</td>
        </tr>
      </tbody>
    </DataTable>
    <div class="score">
      <p v-if="grading.score !== null">
        <b>Score {{ figure(grading.score) }} of 100.</b> Pass mark {{ grading.passMark }}.
      </p>
      <p class="muted">
        <template v-if="grading.rule.rule === 'weighted'"
          >Pass condition: weighted score of at least {{ grading.rule.passMark }}. Rubric weight
          {{ grading.rule.rubricWeight }}.</template
        >
        <template v-else>Pass condition: all graders must pass.</template>
      </p>
    </div>
    <ul v-if="attempts.length" class="rows">
      <li v-for="a in attempts" :key="a.number">
        <div class="split">
          <b>Attempt {{ showCount(a.number) }}</b>
          <ResultBadge v-if="a.ending" :result="a.ending" state="completed" />
          <span v-else class="muted">No result</span>
        </div>
        <p v-if="a.reason" class="muted">{{ a.reason }}</p>
      </li>
    </ul>
    <details v-if="answer">
      <summary>Reference solution</summary>
      <div class="stack solution">
        <p v-if="!hasAnswer" class="muted">No reference solution recorded.</p>
        <LongText v-if="answer.finalAnswer" class="quoted" :text="answer.finalAnswer" />
        <div v-for="file in answer.files" :key="file.path">
          <span class="mono">{{ file.path }}</span>
          <LongText class="quoted mono" :text="file.content" />
        </div>
        <p v-for="path in answer.removedFiles" :key="path">
          <span class="mono">{{ path }}</span> <span class="muted">removed</span>
        </p>
        <LongText v-for="(reply, i) in answer.goodReplies" :key="i" class="quoted" :text="reply" />
      </div>
    </details>
  </AppCard>
</template>

<style scoped>
.values {
  --label-width: 72px;
}

.rows {
  overflow-wrap: anywhere;
}

.rows > li.stack {
  gap: 6px;
}

.rows > li:first-child {
  padding-top: 0;
}

.rows > li:last-child {
  padding-bottom: 0;
}

.split > b {
  font-weight: 500;
}

.score {
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.solution {
  margin-top: 8px;
}
</style>
