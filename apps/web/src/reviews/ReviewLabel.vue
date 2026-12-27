<script setup lang="ts">
import type { ReviewLabel } from '@goblet/api/reviews';
defineProps<{ review: ReviewLabel; projectId: string }>();
</script>
<template>
  <div class="muted">
    <RouterLink
      v-if="review.reviewId"
      class="link"
      :to="'/projects/' + projectId + '/reviews/' + review.reviewId"
      >{{ review.label }}</RouterLink
    >
    <span v-else>{{ review.label }}</span>
    <p v-for="(d, i) in review.dismissed" :key="i">{{ d.finding }} · {{ d.reason }}</p>
  </div>
</template>
