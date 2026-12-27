<script setup lang="ts">
import type { ReviewLabel } from '@goblet/api/reviews';
import { inWords } from '../ui/words';

/** How a task version was reviewed, with the issues its author dismissed. */
defineProps<{ review: ReviewLabel; projectId: string }>();
</script>
<template>
  <div class="muted">
    <RouterLink
      v-if="review.reviewId"
      class="link"
      :to="'/projects/' + projectId + '/reviews/' + review.reviewId"
      >{{ inWords(review.label) }}</RouterLink
    >
    <template v-else>{{ inWords(review.label) }}</template>
    <p v-for="(d, i) in review.dismissed" :key="i">Dismissed. {{ d.finding }}: {{ d.reason }}</p>
  </div>
</template>
