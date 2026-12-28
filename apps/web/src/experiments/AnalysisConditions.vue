<script setup lang="ts">
import type { SettingsReview } from '@goblet/api/plan-settings';
import type { ResultsWorkedOut } from '@goblet/api/results';
import AppCard from '../ui/AppCard.vue';
import { midSentence } from '../ui/words';
import TrialsLink from './TrialsLink.vue';
import { describeReviews } from './verdict-words';

/** What a reader has to know of how the result came about: what is looser, what differs, and how the tasks were reviewed. */
defineProps<{
  limitations: SettingsReview['limitations'];
  overrides: SettingsReview['overrides'];
  /** How many of the planned trials have a score, in words. */
  scored: string | undefined;
  reviews: ResultsWorkedOut['reviews'];
  /** The official score version, and the tasks it leaves out of every config. */
  score: { version: number; taskSet: string | null; leftOut: { name: string; reason: string }[] };
}>();
</script>

<template>
  <AppCard title="Analysis conditions">
    <template #aside><TrialsLink>All trials</TrialsLink></template>
    <p v-if="overrides.length === 0">This experiment ran on the defaults.</p>
    <div class="parts">
      <div v-if="limitations.length > 0">
        <h3>Limitations</h3>
        <ul>
          <li v-for="limitation in limitations" :key="limitation">{{ limitation }}</li>
        </ul>
      </div>
      <div v-if="overrides.length > 0">
        <h3>Changed from the defaults</h3>
        <dl class="values">
          <template v-for="one in overrides" :key="one.setting">
            <dt>{{ one.name }}</dt>
            <dd>{{ one.value }}, default {{ midSentence(one.default) }}</dd>
          </template>
        </dl>
      </div>
      <div>
        <h3>Scoring</h3>
        <p v-if="scored">{{ scored }}</p>
        <p>Official score version {{ score.version }}</p>
        <p v-if="score.taskSet">{{ score.taskSet }}</p>
        <p v-for="{ name, reason } in score.leftOut" :key="name">
          Left out · {{ name }} · {{ reason }}
        </p>
      </div>
      <div v-if="reviews.length > 0">
        <h3>Task review</h3>
        <p>{{ describeReviews(reviews) }}</p>
      </div>
    </div>
  </AppCard>
</template>

<style scoped>
.parts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr));
  gap: 12px 28px;
}

.values {
  --label-width: 130px;
}

h3 {
  margin-bottom: 4px;
  color: var(--muted);
  font-weight: 500;
}

ul {
  margin: 0;
  padding-left: 16px;
}

li + li {
  margin-top: 4px;
}
</style>
