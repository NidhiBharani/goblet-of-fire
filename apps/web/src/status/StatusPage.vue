<script setup lang="ts">
import { computed } from 'vue';
import StateBadge from '../StateBadge.vue';
import { useServiceStatus, type ServiceState, type ServiceStatus } from './useServiceStatus';

const services = useServiceStatus();

const names: Record<ServiceStatus['name'], { label: string; purpose: string }> = {
  api: { label: 'API', purpose: 'Serves this interface' },
  postgresql: { label: 'PostgreSQL', purpose: 'Stores all platform data' },
  redis: { label: 'Redis', purpose: 'Holds the queue and live progress' },
  'grading-service': { label: 'Grading service', purpose: 'Runs the checks that score a trial' },
};

const states = {
  checking: { tone: 'neutral', label: 'Checking' },
  reachable: { tone: 'good', label: 'Reachable' },
  'not-reachable': { tone: 'bad', label: 'Not reachable' },
  unknown: { tone: 'neutral', label: 'Unknown' },
} as const;

function detail(name: ServiceStatus['name'], state: ServiceState): string {
  if (state === 'not-reachable') return 'Did not answer the last check';
  if (state === 'unknown') return 'Cannot be checked until the service above answers';
  return names[name].purpose;
}

const summary = computed(() => {
  if (services.value.some(({ state }) => state === 'checking')) return undefined;
  const down = services.value.filter(({ state }) => state === 'not-reachable').length;
  if (down === 0) return { tone: 'good', label: 'All services reachable' } as const;
  return {
    tone: 'warn',
    label: down === 1 ? '1 service needs attention' : `${String(down)} services need attention`,
  } as const;
});
</script>

<template>
  <header>
    <h1>Setup</h1>
    <span role="status">
      <StateBadge v-if="summary" :tone="summary.tone">{{ summary.label }}</StateBadge>
    </span>
  </header>
  <section class="card" aria-labelledby="services">
    <h2 id="services">Services</h2>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col" class="service">Service</th>
            <th scope="col" class="state">Status</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ name, state } in services" :key="name">
            <th scope="row">{{ names[name].label }}</th>
            <td>
              <StateBadge :tone="states[state].tone">{{ states[state].label }}</StateBadge>
            </td>
            <td>{{ detail(name, state) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

h2 {
  margin-bottom: 10px;
}

.scroll {
  overflow-x: auto;
}

table {
  min-width: 520px;
  table-layout: fixed;
}

.service {
  width: 24%;
}

.state {
  width: 22%;
}
</style>
