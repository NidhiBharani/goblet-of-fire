<script setup lang="ts">
import TrialsLink from '../experiments/TrialsLink.vue';

/** A figure of a report, which leads to the recorded trials it was worked out from. */
defineProps<{ filters?: Record<string, string | undefined> | undefined }>();
</script>
<template>
  <TrialsLink :filters="{ scoring: 'recorded', ...filters }"><slot /></TrialsLink>
</template>
