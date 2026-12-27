<script setup lang="ts">
import TrialRubric from './TrialRubric.vue';
import AppCard from '../ui/AppCard.vue';
import type { TrialAnswer } from '@goblet/api/trial';
import StateBadge from '../ui/StateBadge.vue';
import { checkTypeNames } from '../tasks/check-types';
import LongText from './LongText.vue';
import { computed } from 'vue';
import { trialResults, checkOutcomes } from './trial-results';

const props = defineProps<{ trial: TrialAnswer; projectId: string }>();
const grading = computed(() => props.trial.grading);
const answer = computed(() => grading.value.answer);
</script>

<template>
  <AppCard title="Grader results">
    <p v-if="!trial.result">
      {{ trial.state === 'cancelled' ? 'Cancelled without a result.' : 'Waiting for a result.' }}
    </p>
    <p v-else>
      {{ trialResults[trial.result].label }} · {{ grading.fault ?? trial.attempts.at(-1)?.reason }}
    </p>
    <div v-if="grading.checks.length" role="region" aria-labelledby="check-results">
      <b id="check-results">Check results</b>
      <ul>
        <li v-for="(check, index) in grading.checks" :key="index" class="stack">
          <div class="head">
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
      <b>Rubric · {{ trial.realModel ?? 'Judge not recorded' }}</b>
      <div v-for="criterion in grading.criteria" :key="criterion.id" class="criterion">
        <StateBadge
          :tone="criterion.met === undefined ? 'neutral' : criterion.met ? 'good' : 'bad'"
          >{{
            criterion.met === undefined ? 'Unmarked' : criterion.met ? 'Met' : 'Not met'
          }}</StateBadge
        >
        {{ criterion.text }} · Weight {{ criterion.weight }}
        {{ criterion.required ? '· Required' : '' }}
        <p>{{ criterion.reason }}</p>
        <q class="mono muted" v-if="criterion.quote">{{ criterion.quote }}</q>
      </div>
    </template>
    <p v-if="grading.rule.rule === 'weighted'">
      Pass condition · Weighted score of at least {{ grading.rule.passMark }}. Rubric weight
      {{ grading.rule.rubricWeight }}.
    </p>
    <p v-else>Pass condition · All graders must pass.</p>
    <p v-for="part in trial.grade?.parts" :key="part.name">
      {{ part.name }} · Weight {{ part.weight }} {{ part.required ? '· Required' : '' }} · Earned
      {{ part.earned }}
    </p>
    <b v-if="grading.score !== null"
      >Score {{ grading.score }} of 100 · Pass mark {{ grading.passMark }}%</b
    >
    <template v-if="trial.result?.startsWith('not_scored') || grading.fault">
      <p v-for="a in grading.attempts" :key="a.number">
        Attempt {{ a.number }} · {{ a.ending ? trialResults[a.ending].label : 'No result' }} ·
        {{ a.reason }}
      </p>
    </template>
    <details v-if="answer">
      <summary>Reference solution</summary>
      <LongText v-if="answer.finalAnswer" :text="answer.finalAnswer" />
      <div v-for="file in answer.files" :key="file.path">
        {{ file.path }}<LongText :text="file.content" />
      </div>
      <p v-for="path in answer.removedFiles" :key="path">Removed {{ path }}</p>
      <LongText v-for="(reply, i) in answer.goodReplies" :key="i" :text="reply" />
      <p
        v-if="
          !answer.finalAnswer &&
          !answer.files.length &&
          !answer.removedFiles.length &&
          !answer.goodReplies.length
        "
      >
        No reference solution recorded.
      </p>
    </details>
  </AppCard>
</template>

<style scoped>
.criterion {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  overflow-wrap: anywhere;
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  gap: 6px;
}

li + li {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
}

.head b {
  font-weight: 500;
  overflow-wrap: anywhere;
}

.values {
  grid-template-columns: 72px minmax(0, 1fr);
}
</style>
