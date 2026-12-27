<script setup lang="ts">
import ShareBar from '../ui/charts/ShareBar.vue';
import type { Run } from './runs';
defineProps<{ figure: Run['passRate']; format: (v: number) => string; bar?: boolean }>();
</script>
<template>
  <template v-if="figure">
    <ShareBar v-if="bar" :share="figure.value" thin />
    <strong>{{ format(figure.value) }}</strong>
    <p class="muted">
      {{ format(figure.interval.low) }} to
      {{ figure.interval.high === null ? 'no upper limit' : format(figure.interval.high) }}
    </p>
  </template>
  <span v-else class="muted">Unavailable</span>
</template>
