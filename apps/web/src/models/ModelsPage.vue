<script setup lang="ts">
import { modelSchema, modelDetailSchema, type ModelAnswer } from '@goblet/api/models';
import { useAnswer } from '../api/use-answer';
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { showMoment } from '../experiments/show-moment';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import ModelAssignments from './ModelAssignments.vue';
import ProxyLink from './ProxyLink.vue';
import { useAction } from './use-action';

const session = useSession();
const manage = computed(() => holds(session.value, 'model.manage'));
const router = useRouter();
const path = '/model-entries';
const { data: models, failure, readAgain: refetch } = useAnswer(() => path, modelSchema.array());
const approved = computed(() => models.value?.filter((m) => m.state === 'approved') ?? []);
const synced = computed(() => models.value?.[0]?.lastSyncedAt);
const { pending, error, run } = useAction();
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
function price(value: number | null) {
  return value === null ? 'Unknown' : '$' + String(value);
}
</script>
<template>
  <PageHead title="Models">
    <span v-if="models" class="muted"
      >{{ models.length }} discovered, {{ approved.length }} approved. Last synced
      {{ synced ? showMoment(synced) : 'never' }}.</span
    >
    <template #actions>
      <div class="page-actions">
        <button v-if="holds(session, 'proxy.configure')" class="button" @click="proxy = true">
          Proxy link
        </button>
        <template v-if="manage">
          <button
            class="button"
            @click="
              error = '';
              adding = true;
            "
          >
            Add model
          </button>
          <button class="button primary" :disabled="pending" @click="sync">Sync models</button>
        </template>
      </div>
    </template>
  </PageHead>
  <ProxyLink v-if="proxy" @close="proxy = false" />
  <ModalDialog
    v-if="adding"
    labelled-by="add-title"
    @close="
      adding = false;
      error = '';
    "
  >
    <form class="stack" @submit.prevent="add">
      <h2 id="add-title">Add model</h2>
      <div class="field">
        <label for="name">Proxy name</label
        ><input id="name" v-model.trim="name" required maxlength="500" />
      </div>
      <div class="field">
        <label for="why">Reason</label
        ><input id="why" v-model.trim="reason" required maxlength="500" />
      </div>
      <ErrorNote v-if="error">{{ error }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="pending">Create draft</button
        ><button
          class="button"
          type="button"
          @click="
            adding = false;
            error = '';
          "
        >
          Cancel
        </button>
      </div>
    </form>
  </ModalDialog>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <ErrorNote v-if="error && !adding">{{ error }}</ErrorNote>
  <LoadingState v-if="!models && !failure" />
  <template v-if="models">
    <ModelAssignments :approved="approved" />
    <EmptyState v-if="!models.length" title="No models discovered"
      >Sync models from the proxy link.</EmptyState
    >
    <section v-else class="card stack">
      <h2>Discovered models</h2>
      <DataTable :min-width="680">
        <thead>
          <tr>
            <th>Proxy name</th>
            <th>Family</th>
            <th>Status</th>
            <th>Price per million · input / output</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in models" :key="m.id">
            <th>
              <RouterLink class="mono" :to="'/models/' + m.id">{{ m.name }}</RouterLink>
              <p v-if="m.warning" role="alert">{{ m.warning }}</p>
            </th>
            <td>{{ m.family ?? 'No match' }}</td>
            <td>
              <StateBadge v-if="m.state === 'approved'" tone="good">Approved</StateBadge>
              <StateBadge v-else-if="m.state === 'retired'" tone="neutral">Retired</StateBadge>
              <StateBadge v-else-if="m.state === 'disabled'" tone="neutral">Disabled</StateBadge>
              <StateBadge v-else tone="warn">{{
                !m.family && m.currentVersion.content.origin === 'template'
                  ? 'Registration required'
                  : m.state === 'draft'
                    ? 'Draft'
                    : 'Awaiting approval'
              }}</StateBadge>
            </td>
            <td>
              {{ price(m.currentVersion.content.inputPricePerMillion) }} /
              {{ price(m.currentVersion.content.outputPricePerMillion) }}
              <p v-if="m.currentVersion.content.priceDate" class="muted">
                Updated {{ m.currentVersion.content.priceDate }}
              </p>
            </td>
            <td>
              <span v-if="m.state === 'retired'" class="muted">Cannot be approved</span>
              <button
                v-else-if="manage && m.state === 'disabled'"
                class="button"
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
    </section>
  </template>
</template>
<style scoped>
[role='alert'] {
  color: var(--warn);
  max-width: 320px;
}
</style>
