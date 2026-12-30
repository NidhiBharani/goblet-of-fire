<script setup lang="ts">
import {
  modelSchema,
  modelDetailSchema,
  type ModelAnswer,
  type ModelContent,
} from '@goblet/api/models';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { showDay, showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import ModelAssignments from './ModelAssignments.vue';
import ProxyLink from './ProxyLink.vue';

const session = useSession();
const manage = computed(() => holds(session.value, 'model.manage'));
const router = useRouter();
const path = '/model-entries';
const {
  data: models,
  failure,
  retry,
  readAgain: refetch,
} = useAnswer(() => path, modelSchema.array());
const approved = computed(() => models.value?.filter((m) => m.state === 'approved') ?? []);
const synced = computed(() => models.value?.[0]?.lastSyncedAt);
const { busy: pending, failure: error, run } = useAction();
const proxy = ref(false);
const adding = ref(false);
const name = ref('');
const reason = ref('');
function add() {
  return run(async () => {
    const model = await callApi('POST', path, {
      body: { name: name.value, reason: reason.value },
      answer: modelDetailSchema,
    });
    await router.push('/models/' + model.id);
  });
}
function sync() {
  return run(async () => {
    await callApi('POST', path + '/sync', {
      answer: modelSchema.array(),
      showGatewayError: true,
      limitMs: 45000,
    });
    await refetch();
  });
}
function restore(id: string) {
  return run(async () => {
    await callApi('POST', path + '/' + id + '/approve', { answer: modelSchema });
    await refetch();
  });
}
function action(m: ModelAnswer) {
  if (!manage.value || m.state === 'retired') return 'View';
  if (m.warning) return 'Review';
  if (m.state === 'approved') return 'Edit';
  return !m.family && m.currentVersion.content.origin === 'template' ? 'Register' : 'Review';
}
const twoOrMore = { minimumFractionDigits: 2, maximumFractionDigits: 10 };
/** What a million tokens cost, going in and coming out. */
function price({
  inputPricePerMillion: input,
  cachedInputPricePerMillion: cached,
  outputPricePerMillion: output,
}: ModelContent) {
  if (input === null && output === null) return 'Unknown';
  const side = (value: number | null) =>
    value === null ? 'unknown' : '$' + value.toLocaleString('en', twoOrMore);
  return (
    'Input ' +
    side(input) +
    (cached == null ? '' : ', cached ' + side(cached)) +
    ', output ' +
    side(output)
  );
}
function family(m: ModelAnswer) {
  const { capabilities } = m.currentVersion.content;
  return m.family === capabilities.name ? capabilities.label : (m.family ?? 'No match');
}
function status(m: ModelAnswer): {
  tone: 'good' | 'warn' | 'neutral';
  sign?: 'waiting' | 'locked' | 'over';
  text: string;
} {
  if (m.state === 'approved') return { tone: 'good', text: 'Approved' };
  if (m.state === 'retired') return { tone: 'neutral', sign: 'over', text: 'Retired' };
  if (m.state === 'disabled') return { tone: 'neutral', sign: 'locked', text: 'Disabled' };
  if (!m.family && m.currentVersion.content.origin === 'template')
    return { tone: 'warn', text: 'Registration required' };
  return {
    tone: 'neutral',
    sign: 'waiting',
    text: m.state === 'draft' ? 'Draft' : 'Awaiting approval',
  };
}
function openAdding(open: boolean) {
  error.value = undefined;
  adding.value = open;
}
</script>
<template>
  <PageHead title="Models">
    <span v-if="models" class="muted"
      >{{ models.length }} discovered, {{ approved.length }} approved.
      {{ synced ? 'Last synced ' + showMoment(synced) + '.' : 'Not synced yet.' }}</span
    >
    <template #actions>
      <div class="page-actions">
        <button v-if="holds(session, 'proxy.configure')" class="button" @click="proxy = true">
          Proxy link
        </button>
        <template v-if="manage">
          <button class="button" @click="openAdding(true)">Add model</button>
          <button class="button primary" :disabled="pending" @click="sync">Sync models</button>
        </template>
      </div>
    </template>
  </PageHead>
  <PageTabs label="Models"
    ><RouterLink to="/models">Models</RouterLink
    ><RouterLink to="/judge-calibration">Judge calibration</RouterLink></PageTabs
  >
  <ProxyLink v-if="proxy" @close="proxy = false" />
  <ModalDialog v-if="adding" v-slot="{ close }" title="Add model" @close="openAdding(false)">
    <form class="stack" @submit.prevent="add">
      <FormField v-slot="{ field }" label="Proxy name"
        ><input v-bind="field" v-model.trim="name" class="mono" required maxlength="500"
      /></FormField>
      <FormField v-slot="{ field }" label="Reason"
        ><input v-bind="field" v-model.trim="reason" required maxlength="500"
      /></FormField>
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="pending">Create draft</button
        ><button class="button" type="button" @click="close">Cancel</button>
      </div>
    </form>
  </ModalDialog>
  <ErrorNote v-if="failure" what="Models" :retry>{{ failure }}</ErrorNote>
  <ErrorNote v-if="error && !adding">{{ error }}</ErrorNote>
  <LoadingState v-if="!models && !failure" />
  <template v-if="models">
    <ModelAssignments :approved="approved" />
    <EmptyState v-if="!models.length" title="No models discovered"
      >Sync models from the proxy link.</EmptyState
    >
    <AppCard v-else title="Discovered models">
      <DataTable :min-width="860">
        <thead>
          <tr>
            <th scope="col">Proxy name</th>
            <th scope="col">Family</th>
            <th scope="col">Status</th>
            <th scope="col">Price per million tokens</th>
            <th scope="col"><span class="hidden-text">Action</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in models" :key="m.id">
            <th scope="row">
              <RouterLink class="name mono" :to="'/models/' + m.id">{{ m.name }}</RouterLink>
              <p v-if="m.warning" class="muted">{{ m.warning }}</p>
            </th>
            <td>{{ family(m) }}</td>
            <td>
              <span class="page-actions">
                <StateBadge :tone="status(m).tone" :sign="status(m).sign">{{
                  status(m).text
                }}</StateBadge>
                <StateBadge v-if="m.warning" tone="warn">Model changed</StateBadge>
              </span>
            </td>
            <td>
              {{ price(m.currentVersion.content) }}
              <p v-if="m.currentVersion.content.priceDate" class="muted">
                Updated {{ showDay(m.currentVersion.content.priceDate) }}
              </p>
            </td>
            <td>
              <span v-if="m.state === 'retired'" class="muted">Cannot be approved</span>
              <button
                v-else-if="manage && m.state === 'disabled'"
                class="link"
                :disabled="pending"
                @click="restore(m.id)"
              >
                Restore
              </button>
              <RouterLink v-else class="link" :to="'/models/' + m.id">{{ action(m) }}</RouterLink>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
  </template>
</template>
<style scoped>
th > p {
  max-width: 340px;
}
td:last-child {
  white-space: nowrap;
}
</style>
