<script setup lang="ts">
import FilterPills from '../ui/FilterPills.vue';
import type { TaskSummary } from '@goblet/api/task';
import { computed } from 'vue';
import { useRouter } from 'vue-router';

/** Narrows the task list to one agent. The choice is in the address, so a link keeps it. */
const props = defineProps<{ tasks: TaskSummary[]; agentId?: string | undefined }>();
const router = useRouter();

const agents = computed(() => {
  const found = new Map<string, { id: string; name: string; count: number }>();
  for (const { agent } of props.tasks) {
    const { count } = found.get(agent.id) ?? { count: 0 };
    found.set(agent.id, { ...agent, count: count + 1 });
  }
  return [...found.values()];
});

const choices = computed(() => {
  const chosen = agents.value.find(({ id }) => id === props.agentId);
  return [{ id: undefined, name: 'All', count: props.tasks.length }, ...agents.value].map(
    (choice) => ({ ...choice, pressed: choice.id === chosen?.id }),
  );
});
</script>

<template>
  <FilterPills
    class="card"
    label="Agent"
    :choices="choices"
    @choose="router.replace({ query: $event === undefined ? {} : { agent: $event } })"
  />
</template>
