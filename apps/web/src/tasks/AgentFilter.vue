<script setup lang="ts">
import type { TaskSummary } from '@goblet/api/task';
import { Check } from '@lucide/vue';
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
  <div class="card filter" role="group" aria-labelledby="agent-filter">
    <span id="agent-filter" class="muted">Agent</span>
    <button
      v-for="{ id, name, count, pressed } in choices"
      :key="id ?? 'all'"
      type="button"
      :aria-pressed="pressed"
      @click="router.replace({ query: id === undefined ? {} : { agent: id } })"
    >
      <Check v-if="pressed" :size="14" aria-hidden="true" />
      {{ name }} <span class="count">{{ count }}</span>
    </button>
  </div>
</template>

<style scoped>
.filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.muted {
  margin-right: 6px;
}

button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 28px;
  padding: 0 4px 0 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

button:hover {
  background: var(--quiet);
  border-color: var(--border-strong);
}

button[aria-pressed='true'] {
  color: #ffffff;
  background: var(--accent);
  border-color: var(--accent);
}

.count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  color: var(--text);
  background: var(--track);
  font-weight: 600;
  line-height: 20px;
  text-align: center;
}

button[aria-pressed='true'] .count {
  color: var(--accent);
  background: var(--surface);
}

@media (max-width: 860px) {
  button {
    min-height: 44px;
    padding: 0 12px 0 14px;
  }
}
</style>
