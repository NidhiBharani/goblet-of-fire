<script setup lang="ts">
import type { CheckOutcome, ReviewDetail } from '@goblet/api/reviews';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import StateLine from '../ui/StateLine.vue';
import { checkNumber, titles } from './review';

/** How a task was reviewed, for a role that does not see its answers. */
defineProps<{ review: ReviewDetail }>();
const outcomes: Record<CheckOutcome, { tone: 'good' | 'warn' | 'neutral'; text: string }> = {
  approved: { tone: 'good', text: 'Approved' },
  change_requested: { tone: 'warn', text: 'Change requested' },
  no_issue: { tone: 'good', text: 'No issue found' },
  issue_found: { tone: 'warn', text: 'Issue found' },
  issue_dismissed: { tone: 'neutral', text: 'Issue dismissed by the author' },
  not_finished: { tone: 'neutral', text: 'Not decided' },
};
</script>

<template>
  <AppNote locked
    >Answers are hidden from your role, and so is what the review says about them. The outcome of
    each check stays visible.</AppNote
  >
  <AppCard title="Review checklist">
    <template #aside>{{ review.reviewer ?? 'AI reviewer' }}</template>
    <ol class="rows">
      <li v-for="{ check, outcome } in review.outcomes" :key="check" class="split">
        <h3>{{ checkNumber(check) }}. {{ titles[check] }}</h3>
        <StateLine :tone="outcomes[outcome].tone">{{ outcomes[outcome].text }}</StateLine>
      </li>
    </ol>
  </AppCard>
</template>
