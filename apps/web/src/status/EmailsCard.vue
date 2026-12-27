<script setup lang="ts">
import { emailKinds } from '@goblet/api/email';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';

/** Every email the platform queued, newest first, so one that failed is seen and sent again. */
const emails = z.array(
  z.object({
    id: z.guid(),
    kind: z.enum(Object.keys(emailKinds)),
    to: z.string(),
    state: z.enum(['waiting', 'sent', 'failed']),
    tries: z.number(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    canSendAgain: z.boolean(),
  }),
);
const {
  data: rows,
  failure: listError,
  readAgain,
} = useAnswer(
  () => '/emails',
  emails,
  () => 10000,
);
const NEWEST = 20;
const all = ref(false);
const shown = computed(() => (all.value ? rows.value : rows.value?.slice(0, NEWEST)));
const states = {
  waiting: { tone: 'neutral', sign: 'waiting', label: 'Waiting' },
  sent: { tone: 'good', sign: undefined, label: 'Sent' },
  failed: { tone: 'bad', sign: undefined, label: 'Failed' },
} as const;
const { busy, run, notice, failure } = useAction();
function retry(id: string) {
  return run(async () => {
    await callApi('POST', '/emails/' + id + '/send-again', { answer: z.undefined() });
    await readAgain();
    return 'Email queued again.';
  });
}
function kindName(kind: string) {
  const words = kind.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
</script>

<template>
  <AppCard title="Emails">
    <template v-if="rows && rows.length > NEWEST" #aside>
      <button class="link" type="button" @click="all = !all">
        {{ all ? `Newest ${NEWEST}` : `All ${rows.length}` }}
      </button>
    </template>
    <ErrorNote v-if="listError">{{ listError }}</ErrorNote>
    <LoadingState v-else-if="!rows" />
    <p v-else-if="!rows.length" class="muted">No emails yet</p>
    <ActionNote :failure="failure" :notice="notice" />
    <DataTable v-if="rows?.length" :min-width="720">
      <thead>
        <tr>
          <th scope="col">Recipient</th>
          <th scope="col">Email</th>
          <th scope="col">Status</th>
          <th scope="col" class="number">Tries</th>
          <th scope="col">Last error</th>
          <th scope="col">Queued</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in shown" :key="row.id">
          <th scope="row">{{ row.to }}</th>
          <td>{{ kindName(row.kind) }}</td>
          <td>
            <StateBadge :tone="states[row.state].tone" :sign="states[row.state].sign">{{
              states[row.state].label
            }}</StateBadge>
          </td>
          <td class="number">{{ row.tries }}</td>
          <td>{{ row.lastError ?? '—' }}</td>
          <td class="when">{{ showMoment(row.createdAt) }}</td>
          <td class="when">
            <button v-if="row.canSendAgain" class="link" :disabled="busy" @click="retry(row.id)">
              Send again
            </button>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>

<style scoped>
.when {
  white-space: nowrap;
}
</style>
