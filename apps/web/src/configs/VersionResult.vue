<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import VerdictBadge from '../experiments/VerdictBadge.vue';
defineProps<{ version: CoverageVersion }>();
</script>
<template>
  <template v-if="version.verdict"
    ><VerdictBadge :verdict="version.verdict" />
    <p class="muted">{{ version.experiment }}</p></template
  >
  <span v-else class="muted">{{
    version.tested === null ? 'Unavailable' : version.tested ? 'No verdict' : 'Never tested'
  }}</span>
</template>
