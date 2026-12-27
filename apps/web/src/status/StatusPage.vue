<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useProject } from '../access/session';
import ProxyLink from '../models/ProxyLink.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import EmailsCard from './EmailsCard.vue';
import EmailServerCard from './EmailServerCard.vue';
import {
  useServiceStatus,
  type ProxyLinkState,
  type ServiceState,
  type ServiceStatus,
} from './useServiceStatus';
import { useSetupItems, type SetupItem } from './useSetupItems';

const project = useProject();
const { services, proxyLink } = useServiceStatus();
const setup = useSetupItems();
const linking = ref(false);
const emailServer = useTemplateRef('emailServer');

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

const proxyLinkStates: Record<
  ProxyLinkState,
  { tone: 'good' | 'warn' | 'neutral'; label: string; detail: string }
> = {
  checking: { tone: 'neutral', label: 'Checking', detail: 'Reaches every model' },
  set: { tone: 'good', label: 'Set', detail: 'The first model call shows whether it answers' },
  not_set: {
    tone: 'warn',
    label: 'Not set',
    detail: 'No proxy link is set, so no model can be called',
  },
  canned_model: {
    tone: 'neutral',
    label: 'Canned model',
    detail: 'Scripted replies stand in for the proxy link. Results say nothing about a model',
  },
  unknown: { tone: 'neutral', label: 'Unknown', detail: 'The model gateway could not be asked' },
};

function detail(name: ServiceStatus['name'], state: ServiceState): string {
  if (state === 'not-reachable') return 'Did not answer the last check';
  if (state === 'unknown') return 'Cannot be checked until the service above answers';
  return names[name].purpose;
}

const itemStates = {
  checking: { tone: 'neutral', label: 'Checking' },
  ready: { tone: 'good', label: 'Ready' },
  needed: { tone: 'warn', label: 'Action needed' },
  unknown: { tone: 'neutral', label: 'Unknown' },
} as const;

/** Only the API can say what is set up, so an older answer is not shown as current. */
const items = computed<SetupItem[]>(() => {
  const api = services.value.find(({ name }) => name === 'api')?.state;
  if (api !== 'not-reachable') return setup.value;
  return setup.value.map(({ name }) => ({
    name,
    state: 'unknown',
    detail: 'Cannot be checked until the API answers',
  }));
});

/** Where each item is set up. Email is on this page. */
const fixes = computed(() => ({
  'Model assignments': { label: 'Assign', to: '/models' },
  'Harness adapters': { label: 'Adapters', to: '/adapters' },
  Email: undefined,
  People: project.value && { label: 'Invite', to: `/projects/${project.value.id}/people` },
}));

const summary = computed(() => {
  if (services.value.some(({ state }) => state === 'checking')) return undefined;
  if (items.value.some(({ state }) => state === 'checking')) return undefined;
  const down = services.value.filter(({ state }) => state === 'not-reachable').length;
  if (down > 0) {
    return {
      tone: 'warn',
      label: down === 1 ? '1 service needs attention' : `${String(down)} services need attention`,
    } as const;
  }
  const open =
    items.value.filter(({ state }) => state === 'needed').length +
    (proxyLink.value === 'not_set' ? 1 : 0);
  if (open > 0) {
    return {
      tone: 'warn',
      label: open === 1 ? '1 item needs action' : `${String(open)} items need action`,
    } as const;
  }
  return { tone: 'good', label: 'All services reachable' } as const;
});
</script>

<template>
  <PageHead title="Setup">
    <template #state
      ><span role="status">
        <StateBadge v-if="summary" :tone="summary.tone">{{ summary.label }}</StateBadge>
      </span></template
    >
  </PageHead>
  <div class="columns">
    <div class="column">
      <AppCard title="Setup checklist">
        <DataTable :min-width="640" fixed>
          <thead>
            <tr>
              <th scope="col" class="name-column">Component</th>
              <th scope="col" class="state-column">Status</th>
              <th scope="col">Detail</th>
              <th scope="col" class="fix-column"><span class="hidden-text">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Proxy link</th>
              <td>
                <StateBadge :tone="proxyLinkStates[proxyLink].tone">
                  {{ proxyLinkStates[proxyLink].label }}
                </StateBadge>
              </td>
              <td>{{ proxyLinkStates[proxyLink].detail }}</td>
              <td><button class="link" type="button" @click="linking = true">Configure</button></td>
            </tr>
            <tr v-for="{ name, state, detail: found } in items" :key="name">
              <th scope="row">{{ name }}</th>
              <td>
                <StateBadge :tone="itemStates[state].tone">{{
                  itemStates[state].label
                }}</StateBadge>
              </td>
              <td>{{ found }}</td>
              <td>
                <button
                  v-if="name === 'Email'"
                  class="link"
                  type="button"
                  @click="emailServer?.focus()"
                >
                  Configure
                </button>
                <RouterLink v-else-if="fixes[name]" class="link" :to="fixes[name].to">{{
                  fixes[name].label
                }}</RouterLink>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
      <AppCard title="Services">
        <DataTable :min-width="560" fixed>
          <thead>
            <tr>
              <th scope="col" class="name-column">Service</th>
              <th scope="col" class="state-column">Status</th>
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
        </DataTable>
      </AppCard>
    </div>
    <EmailServerCard ref="emailServer" />
  </div>
  <EmailsCard />
  <ProxyLink v-if="linking" @close="linking = false" />
</template>

<style scoped>
.name-column {
  width: 24%;
}

.state-column {
  width: 23%;
}

.fix-column {
  width: 76px;
}
</style>
