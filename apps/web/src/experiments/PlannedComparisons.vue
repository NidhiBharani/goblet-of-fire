<script setup lang="ts">
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import { counted } from '../ui/words';
import ComparisonAxis from './ComparisonAxis.vue';
import { labelPlan } from './plan-labels';

const props = defineProps<{ plan: Plan; review: PlanReview }>();
const labels = computed(() => labelPlan(props.plan));
</script>

<template>
  <AppCard v-if="plan.comparisons?.length" title="Planned comparisons">
    <p>
      {{ counted(plannedComparisons(plan), 'comparison') }} across
      {{ counted(review.configCount, 'run') }}. Each run uses the same tasks and contributes its
      trials once.
    </p>
    <div class="rows">
      <section
        v-for="c in review.comparisons"
        :key="c.referenceId + '/' + c.configVersionId"
        class="stack"
      >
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
