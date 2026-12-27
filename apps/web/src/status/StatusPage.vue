<script setup lang="ts">
import { proxyAnswer } from '@goblet/api/models';
import { setupAnswer, type SetupItem } from '@goblet/api/platform';
import { computed, ref, useTemplateRef } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import ProxyLink from '../models/ProxyLink.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { inWords, counted } from '../ui/words';
import EmailsCard from './EmailsCard.vue';
import EmailServerCard from './EmailServerCard.vue';
import DemoLink from './DemoLink.vue';
import { useServiceStatus } from './useServiceStatus';

const session = useSession();
const demo = computed(() =>
  session.value?.projects.find((p) => p.demo && holds(session.value, 'experiment.view', p.id)),
);
const { data, failure, readAgain } = useAnswer(
  () => '/setup',
  setupAnswer,
  () => 30000,
);
const { data: proxy } = useAnswer(() => '/proxy-link', proxyAnswer);
const { services, proxyLink } = useServiceStatus();
const linking = ref(false);
const emailServer = useTemplateRef('emailServer');
const names: Partial<Record<SetupItem['key'], string>> = {
  proxy_link: 'Proxy link',
  database: 'PostgreSQL',
  queue: 'Redis',
};
const fixes: Partial<Record<SetupItem['key'], string>> = {
  people: 'Invite',
  model_assignments: 'Assign',
  harness_adapters: 'Adapters',
  task_review: 'Edit policy',
};
const tones = {
  ready: 'good',
  action_needed: 'warn',
  default: 'neutral',
  unknown: 'neutral',
} as const;
const monitored = {
  api: 'api',
  postgresql: 'database',
  redis: 'queue',
  'grading-service': 'grading_service',
} as const;
const checks = computed(() => {
  const live = services.value.map(({ name, state }) => {
    const key = monitored[name];
    const item = data.value?.services.find((s) => s.key === key);
    const down = state === 'not-reachable';
    const ready = state === 'reachable';
    return {
      key,
      name: key === 'api' ? 'API' : (names[key] ?? inWords(key)),
      label: down ? 'Not reachable' : inWords(state),
      tone: down ? 'bad' : ready ? 'good' : 'neutral',
      detail: down
        ? 'Check the service connection.'
        : ready
          ? item?.state === 'ready'
            ? item.detail
            : 'Service answered.'
          : 'Waiting for a response.',
      down,
    } as const;
  });
  return live;
});
const extra = computed(
  () => data.value?.services.filter((item) => !checks.value.some((c) => c.key === item.key)) ?? [],
);
const count = computed(
  () =>
    checks.value.filter((c) => c.down).length +
    [...(data.value?.checklist ?? []), ...extra.value].filter((i) => i.state === 'action_needed')
      .length,
);
const problem = ref<string>();
const guidance: Record<string, string> = {
  api: 'Restart the API service, then check its connection to PostgreSQL.',
  database: 'Start PostgreSQL and check the API database connection.',
  queue: 'Start Redis and check the queue connection.',
  grading_service: 'Restart the grading service and check its connection to the API.',
  workers: 'Restart the orchestrator and check its connection to Redis.',
  containers:
    'Check that Docker and the Docker socket proxy are running, then restart the orchestrator.',
  storage: 'Free disk space on the orchestrator host and check its storage mount.',
  last_restart: 'Restart the orchestrator and check that it can report to Redis.',
};
</script>
<template>
  <PageHead title="Setup">
    <template #state
      ><span role="status"
        ><StateBadge v-if="data" :tone="count ? 'warn' : 'good'"
          >{{ counted(count, 'item') }} {{ count === 1 ? 'needs' : 'need' }} action</StateBadge
        ></span
      ></template
    >
    <template #actions><DemoLink v-if="demo" :project-id="demo.id" /></template>
  </PageHead>
  <div class="columns">
    <div class="column">
      <AppCard title="Setup checklist">
        <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
        <LoadingState v-else-if="!data" />
        <DataTable v-else :min-width="570">
          <thead>
            <tr>
              <th>Component</th>
              <th>Status</th>
              <th>Detail</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in data.checklist" :key="item.key">
              <th scope="row">{{ names[item.key] ?? inWords(item.key) }}</th>
              <td>
                <StateBadge :tone="tones[item.state]">{{ inWords(item.state) }}</StateBadge>
              </td>
              <td>
                <template v-if="item.key === 'proxy_link'"
                  ><span v-if="proxyLink === 'canned_model'">Canned model. </span
                  ><span v-if="proxyLink === 'not_set'"
                    >Not set. No proxy link is set.
                  </span></template
                >{{ item.detail }}
              </td>
              <td>
                <button v-if="item.key === 'email'" class="link" @click="emailServer?.focus()">
                  Configure
                </button>
                <button v-else-if="item.key === 'proxy_link'" class="link" @click="linking = true">
                  Configure
                </button>
                <RouterLink
                  v-else-if="item.fixAt || fixes[item.key]"
                  class="link"
                  :to="
                    item.fixAt ??
                    (item.key === 'harness_adapters'
                      ? '/adapters'
                      : item.key === 'model_assignments'
                        ? '/models'
                        : '/projects/' + session?.projects.find((p) => !p.demo)?.id + '/people')
                  "
                  >{{ fixes[item.key] ?? 'Configure' }}</RouterLink
                >
              </td>
            </tr>
          </tbody></DataTable
        >
      </AppCard>
      <AppCard title="Services">
        <DataTable :min-width="520">
          <thead>
            <tr>
              <th>Service</th>
              <th>Status</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="check in checks" :key="check.key">
              <th scope="row">{{ check.name }}</th>
              <td>
                <StateBadge :tone="check.tone">{{ check.label }}</StateBadge>
              </td>
              <td>
                {{ check.detail }}
                <a
                  v-if="check.down"
                  class="link"
                  href="#service-repair"
                  @click="problem = check.key"
                  >Troubleshoot</a
                >
              </td>
            </tr>
            <tr v-for="item in extra" :key="item.key">
              <th scope="row">{{ inWords(item.key) }}</th>
              <td>
                <StateBadge :tone="tones[item.state]">{{ inWords(item.state) }}</StateBadge>
              </td>
              <td>
                {{ item.detail }}
                <a v-if="item.fixAt" class="link" href="#service-repair" @click="problem = item.key"
                  >Troubleshoot</a
                >
              </td>
            </tr>
          </tbody></DataTable
        >
      </AppCard>
      <AppCard v-if="problem" id="service-repair" title="Service recovery">
        <p>{{ guidance[problem] }}</p>
        <button class="button" @click="readAgain()">Check again</button>
      </AppCard>
    </div>
    <div class="column">
      <EmailServerCard ref="emailServer" @saved="readAgain()" />
      <AppCard title="LiteLLM proxy">
        <dl class="values">
          <dt>Address</dt>
          <dd>{{ proxy?.address ?? 'Not set' }}</dd>
          <dt>Key</dt>
          <dd>{{ proxy?.keySet ? 'Saved' : 'Not set' }}</dd>
        </dl>
        <button class="button" @click="linking = true">Change</button>
      </AppCard>
    </div>
  </div>
  <EmailsCard />
  <ProxyLink
    v-if="linking"
    @close="
      linking = false;
      readAgain();
    "
  />
</template>
