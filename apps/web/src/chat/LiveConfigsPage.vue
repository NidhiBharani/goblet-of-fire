<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import SettingsList from '../configs/SettingsList.vue';
import ChatTabs from './ChatTabs.vue';
import { liveConfigs } from './answers';

const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId;
const { data: agents, failure } = useAnswer(() => root + '/live-configs', liveConfigs);
</script>
<template>
  <PageHead title="Live configs"
    ><span class="muted">Chat and API use over the last 7 days</span></PageHead
  >
  <ChatTabs :project-id="projectId" />
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!agents" />
  <EmptyState v-else-if="!agents.length" title="No agents yet" />
  <section v-else class="card">
    <DataTable :min-width="730">
      <thead>
        <tr>
          <th>Agent</th>
          <th>Live config</th>
          <th>Harness</th>
          <th>Model</th>
          <th>Settings</th>
          <th>Chats</th>
          <th>API calls</th>
          <th>Access</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="agent in agents" :key="agent.id">
          <th scope="row">{{ agent.name }}</th>
          <template v-if="agent.live">
            <td>
              {{ agent.live.name }} v{{ agent.live.version
              }}<ErrorNote v-if="agent.live.reason">{{ agent.live.reason }}</ErrorNote>
            </td>
            <td>{{ agent.live.harness }}</td>
            <td>{{ agent.live.model }}</td>
            <td>
              <details>
                <summary>Memory {{ agent.live.settings.memoryMode.replaceAll('_', ' ') }}</summary>
                <SettingsList :settings="agent.live.settings" />
              </details>
            </td>
          </template>
          <td v-else colspan="4"><StateBadge tone="warn">No live config</StateBadge></td>
          <td>{{ agent.chats }}</td>
          <td>{{ agent.calls }}</td>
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
  </section>
</template>
