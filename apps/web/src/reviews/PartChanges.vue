<script setup lang="ts">
import type { ReviewDetail } from '@goblet/api/reviews';
import ChangedWords from '../ui/ChangedWords.vue';
import { inWords } from '../ui/words';
import { asText } from './review';

/** The parts that differ from the version this one is compared with, old beside new. */
defineProps<{ review: ReviewDetail }>();
</script>

<template>
  <div v-for="change in review.changes" :key="change.part" class="stack change">
    <h3>{{ inWords(change.part) }}</h3>
    <div class="columns even">
      <div class="quoted">
        <div class="muted">Version {{ review.previousNumber }}</div>
        <div>
          <ChangedWords
            old
            :text="asText(review, change.part, change.old)"
            :other="asText(review, change.part, change.new)"
          />
        </div>
      </div>
      <div class="quoted new">
        <div class="muted">Version {{ review.number }}</div>
        <div>
          <ChangedWords
            :text="asText(review, change.part, change.new)"
            :other="asText(review, change.part, change.old)"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.change {
  gap: 4px;
}
</style>
