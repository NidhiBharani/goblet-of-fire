<script setup lang="ts">
import { holds, useSession } from '../access/session';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';

/** An experiment as files: every trial, score, cost and config version. Only once it has results. */
withDefaults(
  defineProps<{ projectId: string; experimentId: string; verb?: string; original?: boolean }>(),
  {
    verb: 'Download',
  },
);
const session = useSession();
const { choice } = useAwaitingDiagnosis();
</script>
<template>
  <template v-if="holds(session, 'result.export', projectId)">
    <a
      v-for="format in ['json', 'csv']"
      :key="format"
      class="button"
      :href="`/api/projects/${projectId}/experiments/${experimentId}/export?awaiting-diagnosis=${choice}&format=${format}${original ? '&scoring=original' : ''}`"
      download
      >{{ verb }} {{ format.toUpperCase() }}</a
    >
  </template>
</template>
