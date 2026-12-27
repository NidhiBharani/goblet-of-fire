<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import { liveConfigs } from '../chat/answers';
import StateBadge from '../ui/StateBadge.vue';

/**
 * The agents these versions of a config are live for, and nothing when there is none. It reads what
 * `agent.view` allows.
 */
const props = defineProps<{
  projectId: string;
  versions: CoverageVersion[];
  /** The version the mark stands beside. A mark for another one says its number. */
  beside: string;
}>();
const { data: agents, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/live-configs',
  liveConfigs,
);
const marks = computed(() =>
  props.versions.flatMap(({ versionId, number }) => {
    const names = (agents.value ?? [])
      .filter((agent) => agent.live?.configVersionId === versionId)
      .map((agent) => agent.name);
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
/* Several agents wrap, also in a table column that does not. */
p {
  white-space: normal;
}
</style>
