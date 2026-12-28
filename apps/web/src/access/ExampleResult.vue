<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
</script>

<template>
  <AppCard title="Evaluate agents across harness, model and settings">
    <IntervalPlot
      :low="-82"
      :high="-38"
      :value="-62"
      tone="bad"
      :axis="{ below: 'Worse than baseline', above: 'Better than baseline' }"
    />
    <p class="muted">Example: 62 points worse than baseline, interval 38 to 82</p>
  </AppCard>
</template>
