<script setup lang="ts">
import { proxyAnswer } from '@goblet/api/models';
import { setupAnswer, type SetupItem } from '@goblet/api/platform';
import { computed, ref, useTemplateRef } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import ProxyLink from '../models/ProxyLink.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted, inWords } from '../ui/words';
import DemoLink from './DemoLink.vue';
import EmailsCard from './EmailsCard.vue';
import EmailServerCard from './EmailServerCard.vue';
import { useServiceStatus, type ServiceState, type ServiceStatus } from './useServiceStatus';

const CHECK_EVERY_MS = 30_000;

const session = useSession();
const demo = computed(() =>
  session.value?.projects.find((p) => p.demo && holds(session.value, 'experiment.view', p.id)),
);
const { data, failure, retry, readAgain } = useAnswer(
  () => '/setup',
  setupAnswer,
  () => CHECK_EVERY_MS,
);
const {
  data: proxy,
  failure: proxyFailure,
  retry: retryProxy,
  readAgain: readProxy,
} = useAnswer(() => '/proxy-link', proxyAnswer);
const { services, proxyLink } = useServiceStatus();
const linking = ref(false);
const emailServer = useTemplateRef('emailServer');

const itemStates = {
  ready: { tone: 'good', label: 'Ready' },
  action_needed: { tone: 'warn', label: 'Action needed' },
  default: { tone: 'good', label: 'Default' },
  unknown: { tone: 'neutral', label: 'Unknown' },
} as const;

const checklist = computed(() => {
  const people = session.value?.projects.find((p) => !p.demo);
  const pages: Partial<Record<SetupItem['key'], { label: string; to: string | undefined }>> = {
    model_assignments: { label: 'Assign', to: '/models' },
    harness_adapters: { label: 'Adapters', to: '/adapters' },
    people: { label: 'Invite', to: people && `/projects/${people.id}/people` },
    task_review: { label: 'Edit policy', to: undefined },
  };
  return data.value?.checklist.map((item) => {
    const { key, state, detail, fixAt } = item;
    const page = pages[key];
    const canned = key === 'proxy_link' && state === 'ready' && proxyLink.value === 'canned_model';
    const missing = key === 'proxy_link' && proxyLink.value === 'not_set';
    return {
      key,
      name: inWords(key),
      ...(canned ? ({ tone: 'neutral', label: 'Canned model' } as const) : itemStates[state]),
      detail: canned
        ? 'Scripted replies stand in for the proxy link. Results say nothing about a model'
        : missing
          ? 'No proxy link is set, so no model can be called'
          : detail,
      page: page && { label: page.label, to: fixAt ?? page.to },
    };
  });
});

/** The four that the status asks every few seconds. */
const watched: Record<ServiceStatus['name'], { name: string; purpose: string; repair: string }> = {
  api: {
    name: 'API',
    purpose: 'Serves this interface',
    repair: 'Restart the API service, then check its connection to PostgreSQL.',
  },
  postgresql: {
    name: 'PostgreSQL',
    purpose: 'Stores all platform data',
    repair: 'Start PostgreSQL, then check the connection from the API.',
  },
  redis: {
    name: 'Redis',
    purpose: 'Holds the queue and live progress',
    repair: 'Start Redis, then check the connection from the API and the orchestrator.',
  },
  'grading-service': {
    name: 'Grading service',
    purpose: 'Runs the checks that score a trial',
    repair: 'Restart the grading service, then check its connection to the API.',
  },
};
const serviceStates = {
  checking: { tone: 'neutral', label: 'Checking' },
  reachable: { tone: 'good', label: 'Reachable' },
  'not-reachable': { tone: 'bad', label: 'Not reachable' },
  unknown: { tone: 'neutral', label: 'Unknown' },
} as const;
/** Those only Setup asks about, because the orchestrator reports them. */
const reported: Partial<Record<SetupItem['key'], string>> = {
  workers: 'Restart the orchestrator, then check its connection to Redis.',
  containers: 'Check that Docker and its socket proxy are running, then restart the orchestrator.',
  storage: 'Free disk space on the host of the orchestrator, then check its storage mount.',
  last_restart: 'Restart the orchestrator, then check that it can report to Redis.',
};
function detailOf(name: ServiceStatus['name'], state: ServiceState): string {
  if (state === 'not-reachable') return 'Did not answer the last check';
  if (state === 'unknown') return 'Cannot be checked until the service above answers';
  return watched[name].purpose;
}
const rows = computed(() => {
  const apiDown = services.value.some(
    ({ name, state }) => name === 'api' && state === 'not-reachable',
  );
  return [
    ...services.value.map(({ name, state }) => ({
      key: name,
      name: watched[name].name,
      ...serviceStates[state],
      detail: detailOf(name, state),
      repair: state === 'not-reachable' ? watched[name].repair : undefined,
    })),
    ...(data.value?.services ?? [])
      .filter(({ key }) => reported[key])
      .map(({ key, state, detail }) => ({
        key,
        name: inWords(key),
        ...itemStates[apiDown ? 'unknown' : state],
        detail: apiDown ? 'Cannot be checked until the API answers' : detail,
        repair: !apiDown && state === 'action_needed' ? reported[key] : undefined,
      })),
  ];
});
const repairing = ref<{ name: string; repair: string }>();

/** An older answer is not counted once the API stops giving new ones. */
const open = computed(
  () =>
    (failure.value ? 0 : (data.value?.checklist ?? []).filter(needsAction).length) +
    rows.value.filter(({ repair }) => repair).length,
);
function needsAction({ state }: SetupItem): boolean {
  return state === 'action_needed';
}
async function linked() {
  linking.value = false;
  await Promise.all([readAgain(), readProxy()]);
}
</script>

<template>
  <PageHead title="Setup">
    <template #state
      ><span role="status"
        ><StateBadge v-if="data || open" :tone="open ? 'warn' : 'good'"
          >{{ open ? counted(open, 'item') : 'No items' }}
          {{ open === 1 ? 'needs' : 'need' }} action</StateBadge
        ></span
      ></template
    >
    <template #actions><DemoLink v-if="demo" :project-id="demo.id" /></template>
  </PageHead>
  <div class="columns">
    <div class="column">
      <AppCard title="Setup checklist">
        <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
        <LoadingState v-else-if="!checklist" />
        <DataTable v-else :min-width="620" fixed>
          <thead>
            <tr>
              <th scope="col" class="name-column">Component</th>
              <th scope="col" class="state-column">Status</th>
              <th scope="col">Detail</th>
              <th scope="col" class="fix-column"><span class="hidden-text">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in checklist" :key="item.key">
              <th scope="row">{{ item.name }}</th>
              <td>
                <StateBadge :tone="item.tone">{{ item.label }}</StateBadge>
              </td>
              <td>{{ item.detail }}</td>
              <td>
                <button
                  v-if="item.key === 'email'"
                  class="link"
                  type="button"
                  @click="emailServer?.focus()"
                >
                  Configure
                </button>
                <button
                  v-else-if="item.key === 'proxy_link'"
                  class="link"
                  type="button"
                  @click="linking = true"
                >
                  Configure
                </button>
                <RouterLink v-else-if="item.page?.to" class="link" :to="item.page.to">{{
                  item.page.label
                }}</RouterLink>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
      <AppCard title="Services">
        <DataTable :min-width="620" fixed>
          <thead>
            <tr>
              <th scope="col" class="name-column">Service</th>
              <th scope="col" class="state-column">Status</th>
              <th scope="col">Detail</th>
              <th scope="col" class="fix-column"><span class="hidden-text">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ key, name, tone, label, detail, repair } in rows" :key="key">
              <th scope="row">{{ name }}</th>
              <td>
                <StateBadge :tone="tone">{{ label }}</StateBadge>
              </td>
              <td>{{ detail }}</td>
              <td>
                <button
                  v-if="repair"
                  class="link"
                  type="button"
                  @click="repairing = { name, repair }"
                >
                  Recover
                </button>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
    </div>
    <div class="column">
      <EmailServerCard ref="emailServer" @saved="readAgain()" />
      <AppCard title="LiteLLM proxy">
        <ErrorNote v-if="proxyFailure" :retry="retryProxy">{{ proxyFailure }}</ErrorNote>
        <LoadingState v-else-if="!proxy" />
        <template v-else>
          <dl class="values proxy">
            <dt>Address</dt>
            <dd>{{ proxy.address ?? 'Not set' }}</dd>
            <dt>Key</dt>
            <dd>{{ proxy.keySet ? 'Saved' : 'Not set' }}</dd>
          </dl>
          <button class="button" type="button" @click="linking = true">Change</button>
        </template>
      </AppCard>
    </div>
  </div>
  <EmailsCard />
  <ProxyLink v-if="linking" @close="linked" />
  <ModalDialog
    v-if="repairing"
    :title="repairing.name + ' recovery'"
    @close="
      repairing = undefined;
      readAgain();
    "
  >
    <p>{{ repairing.repair }}</p>
    <p class="muted">Setup checks again on its own.</p>
    <template #actions="{ close }"
      ><button class="button" type="button" @click="close">Close</button></template
    >
  </ModalDialog>
</template>

<style scoped>
.name-column {
  width: 24%;
}

.state-column {
  width: 147px;
}

.fix-column {
  width: 76px;
}

.proxy {
  --label-width: 64px;
}
</style>
