<script setup lang="ts">
import type { ReviewLabel } from '@goblet/api/reviews';
import { computed } from 'vue';

/** How a task version was reviewed, as a line of its own. */
const props = defineProps<{ review: ReviewLabel; projectId: string }>();
/** The API words it for the middle of a sentence. */
const label = computed(
  () => props.review.label.charAt(0).toUpperCase() + props.review.label.slice(1),
);
</script>
<template>
  <div class="muted">
    <RouterLink
      v-if="review.reviewId"
      class="link"
      :to="'/projects/' + projectId + '/reviews/' + review.reviewId"
      >{{ label }}</RouterLink
    >
    <span v-else>{{ label }}</span>
    <p v-for="(d, i) in review.dismissed" :key="i">{{ d.finding }} · {{ d.reason }}</p>
  </div>
</template>
