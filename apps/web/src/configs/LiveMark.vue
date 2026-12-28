<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import { deployments, channelName } from '../chat/deployments';
import StateBadge from '../ui/StateBadge.vue';

/**
 * The deployments these versions of a config are live for, and nothing when there is none. It reads what
 * `deployment.view` allows.
 */
const props = defineProps<{
  projectId: string;
  versions: CoverageVersion[];
  /** The version the mark stands beside. A mark for another one says its number. */
  beside: string;
}>();
const { data: rows, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/deployments',
  deployments,
);
const marks = computed(() =>
  props.versions.flatMap(({ versionId, number }) => {
    const names = (rows.value ?? [])
      .filter((d) => d.enabled && d.configVersionId === versionId)
      .map((d) => d.name + ' (' + channelName(d.channel) + ')');
    if (!names.length) return [];
    const which = versionId === props.beside ? 'Live' : `Version ${String(number)} live`;
    return [{ versionId, words: `${which} for ${names.join(', ')}` }];
  }),
);
</script>

<template>
  <p v-if="failure" class="muted">Live state unavailable</p>
  <template v-else>
    <p v-for="{ versionId, words } in marks" :key="versionId">
      <StateBadge tone="good" sign="live">{{ words }}</StateBadge>
    </p>
  </template>
</template>

<style scoped>
/* Several deployments wrap, also in a table column that does not. */
p {
  white-space: normal;
}
</style>
