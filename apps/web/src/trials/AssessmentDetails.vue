<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import type { GradeResult } from '@goblet/contracts';
import { computed } from 'vue';
import { checkTypeNames } from '../tasks/check-types';
import RubricMarks from '../tasks/RubricMarks.vue';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';
import LongText from './LongText.vue';
import { checkOutcomes } from './trial-results';

/** An individual assessment, or the weighted breakdown for a trial with several assessments. */
const props = defineProps<{
  grading?: Pick<TrialAnswer['grading'], 'checks' | 'criteria' | 'answer'> | undefined;
  grade?: GradeResult | null | undefined;
  model?: string | null | undefined;
}>();
const answer = computed(() => props.grading?.answer);
const hasAnswer = computed(
  () =>
    answer.value !== undefined &&
    (!!answer.value.finalAnswer ||
      answer.value.files.length > 0 ||
      answer.value.removedFiles.length > 0 ||
      answer.value.goodReplies.length > 0),
);

const figure = (value: number) => value.toLocaleString('en', { maximumSignificantDigits: 6 });
</script>

<template>
  <div v-if="grading?.checks.length" role="region" aria-label="Check results">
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

  <RubricMarks
    v-if="grade?.rubric_result && grading"
    :result="grade.rubric_result"
    :criteria="grading.criteria"
    :model
  />
  <template v-else-if="grading?.criteria.length">
    <h3>Rubric, {{ model ? `judged by ${model}` : 'judge not recorded' }}</h3>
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
  <DataTable v-if="grade?.scoring.rule === 'weighted' && grade.parts.length">
    <thead>
      <tr>
        <th>{{ grading ? 'Grader' : 'Assessment' }}</th>
        <th class="number">Weight</th>
        <th class="number">Earned</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="part in grade.parts" :key="part.name">
        <th scope="row">
          {{ part.name }} <span v-if="part.required" class="muted">required</span>
        </th>
        <td class="number">{{ figure(part.weight) }}</td>
        <td class="number">{{ figure(part.earned) }}</td>
      </tr>
    </tbody>
  </DataTable>

  <div v-if="grade" class="score">
    <p>
      <b>Score {{ figure(grade.score) }} of 100.</b> Pass mark {{ grade.pass_mark }}.
    </p>
    <p v-if="!grading" class="muted">
      The score is the share of total weight earned. Every required step, check and criterion must
      pass. A stop or a budget breach fails the trial.
    </p>
    <p v-else-if="grade.scoring.rule === 'weighted'" class="muted">
      Weighted score of at least {{ grade.scoring.passMark }}. Rubric weight
      {{ grade.scoring.rubricWeight }}.
    </p>
    <p v-else class="muted">For this assessment, all graders must pass.</p>
  </div>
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
