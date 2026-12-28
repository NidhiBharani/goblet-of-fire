<script setup lang="ts">
import type { Dashboard } from '@goblet/api/dashboard';
import type { Budget } from '@goblet/api/experiment-options';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { channelName } from '../chat/deployments';
import { showMonth } from '../experiments/show-moment';
import { showCost } from '../trials/trace-figures';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted } from '../ui/words';

type Deployment = Dashboard['deployments'][number];
const props = defineProps<{
  projectId: string;
  deployments: Deployment[];
  budget: Budget | undefined;
}>();
const root = computed(() => '/projects/' + props.projectId);
const session = useSession();
const purposes: Record<string, string> = {
  playground: 'Playground',
  chat: 'Chat',
  api_call: 'API',
};
const monthly = computed(() => props.budget?.byPurpose.filter((p) => p.purpose in purposes));
function limit(d: Deployment) {
  if (d.spentTodayUsd >= d.dailySpendUsd) return 'Daily limit reached';
  if (d.callsLastMinute >= d.callsPerMinute) return 'Rate limit reached';
  const shared = d.sharedAllowance;
  if (shared && shared.spentTodayUsd >= shared.dailySpendUsd) return 'Shared daily limit reached';
  return null;
}
</script>
<template>
  <AppCard title="Deployment usage">
    <template #aside
      ><RouterLink class="link" :to="root + '/chat-deployments'">Chat settings</RouterLink
      ><RouterLink class="link" :to="root + '/api-deployments'">API settings</RouterLink></template
    >
    <p v-if="!deployments.length" class="muted">No deployments yet.</p>
    <DataTable v-else :min-width="730">
      <thead>
        <tr>
          <th scope="col">Deployment</th>
          <th scope="col">Status</th>
          <th scope="col">Model and harness</th>
          <th scope="col" class="number">Last 7 days</th>
          <th scope="col" class="number">Last minute</th>
          <th scope="col" class="number">Today, UTC</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="d in deployments" :key="d.id">
          <th scope="row">
            <RouterLink
              class="name"
              :to="{ path: root + '/' + d.channel + '-deployments', query: { deployment: d.id } }"
              >{{ d.name }}</RouterLink
            >
            <p>
              <RouterLink
                v-if="d.channel === 'chat' && holds(session, 'chat.use', projectId)"
                class="link"
                :to="{ path: root + '/chat', query: { deployment: d.id } }"
                >Chat</RouterLink
              >
              <RouterLink
                v-else-if="d.channel === 'api' && holds(session, 'api.manage', projectId)"
                class="link"
                :to="root + '/deployments/' + d.id + '/api'"
                >API access</RouterLink
              >
              <span v-else class="muted">{{ channelName(d.channel) }}</span>
            </p>
          </th>
          <td>
            <StateBadge v-if="!d.enabled" tone="neutral">Disabled</StateBadge>
            <StateBadge v-else tone="good" sign="live">Enabled</StateBadge>
            <p v-if="d.enabled && limit(d)">
              <StateBadge tone="warn">{{ limit(d) }}</StateBadge>
            </p>
          </td>
          <td>{{ d.version?.name ?? 'No versions selected' }}</td>
          <td class="number">
            {{ counted(d.calls, 'call') }}
            <p v-if="d.channel === 'chat'" class="muted">{{ counted(d.chats, 'chat') }}</p>
          </td>
          <td class="number">{{ d.callsLastMinute }} of {{ d.callsPerMinute }}</td>
          <td class="number">
            <template v-if="d.unknownReplies">Known spend </template
            >{{ showCost(d.spentTodayUsd) }} of {{ showCost(d.dailySpendUsd) }}
            <p v-if="d.unknownReplies" class="muted">
              {{ counted(d.unknownReplies, 'reply', 'replies') }} with unknown cost
            </p>
            <p v-if="d.sharedAllowance" class="muted">
              Shared known spend {{ showCost(d.sharedAllowance.spentTodayUsd) }} of
              {{ showCost(d.sharedAllowance.dailySpendUsd) }}
              <template v-if="d.sharedAllowance.unknownReplies">
                · {{ counted(d.sharedAllowance.unknownReplies, 'reply', 'replies') }} with unknown
                cost
              </template>
            </p>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p v-if="deployments.some((d) => d.sharedAllowance)" class="muted">
      A shared daily spend limit covers both channels. Each charge counts once.
    </p>
    <p v-if="budget" class="muted">
      {{ showMonth(budget.month) }} project spend includes
      <span v-for="(p, index) in monthly" :key="p.purpose"
        >{{ index ? ' · ' : '' }}{{ purposes[p.purpose] }} {{ showCost(p.spentUsd)
        }}<template v-if="p.unknownPriceCalls">
          ({{ counted(p.unknownPriceCalls, 'call') }} without a price)</template
        ></span
      >
    </p>
  </AppCard>
</template>
