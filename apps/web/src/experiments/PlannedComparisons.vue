<script setup lang="ts">
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { computed, ref, watch } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import { counted } from '../ui/words';
import ComparisonAxis from './ComparisonAxis.vue';
import { labelPlan } from './plan-labels';

const props = defineProps<{ plan: Plan; review: PlanReview }>();
const labels = computed(() => labelPlan(props.plan));
const perPage = 50;
const start = ref(0);
watch(
  () => props.plan.baselineId,
  () => {
    start.value = 0;
  },
);
const pairs = computed(() => props.review.comparisons.slice(start.value, start.value + perPage));
</script>

<template>
  <AppCard v-if="plan.comparisons?.length" title="Planned comparisons">
    <p>
      {{ counted(plannedComparisons(plan), 'comparison') }} across
      {{ counted(review.configCount, 'run') }}. Each run uses the same tasks and contributes its
      trials once.
    </p>
    <div v-if="review.comparisons.length > perPage" class="toolbar">
      <button type="button" class="button" :disabled="start === 0" @click="start -= perPage">
        Previous
      </button>
      <span aria-live="polite"
        >{{ start + 1 }} to {{ start + pairs.length }} of {{ review.comparisons.length }}</span
      >
      <button
        type="button"
        class="button"
        :disabled="start + pairs.length >= review.comparisons.length"
        @click="start += perPage"
      >
        Next
      </button>
    </div>
    <div class="rows">
      <section v-for="c in pairs" :key="c.referenceId + '/' + c.configVersionId" class="stack">
        <h3>
          <ConfigName
            :name="labels.name(c.configVersionId)"
            :place="labels.place(c.configVersionId)"
          />
          against
          <ConfigName :name="labels.name(c.referenceId)" :place="labels.place(c.referenceId)" />
        </h3>
        <ComparisonAxis :comparison="c" />
      </section>
    </div>
  </AppCard>
</template>
