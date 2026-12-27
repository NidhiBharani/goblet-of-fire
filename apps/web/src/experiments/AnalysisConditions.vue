<script setup lang="ts">
import type { SettingsReview } from '@goblet/api/plan-settings';
import type { ResultsWorkedOut } from '@goblet/api/results';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import TrialsLink from './TrialsLink.vue';

/** What a reader has to know of how the result came about: what is looser, what differs, and how the tasks were reviewed. */
const props = defineProps<{
  limitations: SettingsReview['limitations'];
  overrides: SettingsReview['overrides'];
  reviews: ResultsWorkedOut['reviews'];
  /** The official score version, and the tasks it leaves out of every config. */
  score: { version: number; taskSet: string | null; leftOut: { name: string; reason: string }[] };
}>();

const reviewed = computed(() => {
  const counts = new Map<string, number>();
  for (const { review } of props.reviews)
    counts.set(review.label, (counts.get(review.label) ?? 0) + 1);
  return [...counts]
    .map(([label, tasks]) => `${String(tasks)} ${tasks === 1 ? 'task' : 'tasks'} ${label}`)
    .join(', ');
});
const dismissed = computed(() => props.reviews.flatMap(({ review }) => review.dismissed));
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
            <dd>{{ one.value }}, default {{ one.default }}</dd>
          </template>
        </dl>
      </div>
      <div>
        <h3>Scoring</h3>
        <p>Official score version {{ score.version }}</p>
        <p v-if="score.taskSet">{{ score.taskSet }}</p>
        <p v-for="{ name, reason } in score.leftOut" :key="name">
          Left out · {{ name }} · {{ reason }}
        </p>
      </div>
      <div v-if="reviews.length > 0">
        <h3>Task review</h3>
        <p>{{ reviewed }}</p>
        <dl v-if="dismissed.length > 0" class="values dismissed">
          <template v-for="({ finding, reason }, index) in dismissed" :key="index">
            <dt>Finding dismissed</dt>
            <dd>
              {{ finding }}
              <p class="muted">{{ reason }}</p>
            </dd>
          </template>
        </dl>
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

.dismissed {
  --label-width: 120px;

  margin-top: 6px;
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
