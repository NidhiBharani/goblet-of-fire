<script setup lang="ts">
import { useRoute, RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { harnessText, plainWords } from '../ui/words';
import SettingsList from '../configs/SettingsList.vue';
import ChatTabs from './ChatTabs.vue';
import { liveConfigs } from './answers';

const props = defineProps<{ projectId: string }>();
const route = useRoute();
const root = '/projects/' + props.projectId;
const { data: agents, failure, retry } = useAnswer(() => root + '/live-configs', liveConfigs);
</script>
<template>
  <PageHead title="Live configs"
    ><span class="muted">Chat and API use over the last 7 days</span></PageHead
  >
  <ChatTabs
    :project-id="projectId"
    :agent-id="agents?.find((a) => a.id === route.query['agent'])?.id ?? agents?.[0]?.id"
  />
  <ErrorNote v-if="failure" what="Live configs" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!agents" />
  <EmptyState v-else-if="!agents.length" title="No agents yet"
    >Add an agent to make a config live for it.</EmptyState
  >
  <AppCard v-else>
    <DataTable :min-width="820">
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">Live config</th>
          <th scope="col">Harness</th>
          <th scope="col">Model</th>
          <th scope="col">Settings</th>
          <th scope="col" class="number">Chats</th>
          <th scope="col" class="number">API calls</th>
          <th scope="col"><span class="hidden-text">Access</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="agent in agents" :key="agent.id">
          <th scope="row">{{ agent.name }}</th>
          <template v-if="agent.live">
            <td>
              <RouterLink class="name" :to="root + '/configs/' + agent.live.configVersionId"
                >{{ agent.live.name }} v{{ agent.live.version }}</RouterLink
              >
              <template v-if="agent.live.reason"
                ><br /><StateBadge tone="bad">Unavailable</StateBadge>
                <p class="muted">{{ agent.live.reason }}</p></template
              >
            </td>
            <td>{{ harnessText(agent.live.harness) }}</td>
            <td>{{ agent.live.model }}</td>
            <td>
              <details>
                <summary>Memory {{ plainWords(agent.live.settings.memoryMode) }}</summary>
                <SettingsList :settings="agent.live.settings" />
              </details>
            </td>
          </template>
          <td v-else colspan="4">
            <StateBadge tone="warn">No live config</StateBadge>
          </td>
          <td class="number">{{ agent.chats.toLocaleString('en') }}</td>
          <td class="number">{{ agent.calls.toLocaleString('en') }}</td>
          <td>
            <div class="page-actions">
              <RouterLink class="link" :to="{ path: root + '/chat', query: { agent: agent.id } }"
                >Chat</RouterLink
              >
              <RouterLink class="link" :to="root + '/agents/' + agent.id + '/api'">API</RouterLink>
            </div>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
<style scoped>
.page-actions {
  flex-wrap: nowrap;
  justify-content: flex-end;
}
tr:has(details[open]) > * {
  vertical-align: top;
}
details[open] > summary {
  margin-bottom: 6px;
}
</style>
