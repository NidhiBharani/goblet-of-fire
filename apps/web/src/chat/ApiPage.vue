<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { chatOptions, history } from './answers';
import ApiAccess from './ApiAccess.vue';
import ApiLimits from './ApiLimits.vue';
import ApiSamples from './ApiSamples.vue';
import ChatTabs from './ChatTabs.vue';
import CopyButton from './CopyButton.vue';
import PublishConfig from './PublishConfig.vue';

const props = defineProps<{ projectId: string; agentId: string }>();
const session = useSession();
const manage = computed(() => holds(session.value, 'api.manage', props.projectId));
const root = '/projects/' + props.projectId;
const path = computed(() => root + '/agents/' + props.agentId);
const {
  data: options,
  failure,
  readAgain,
} = useAnswer(
  () => root + '/chat-options?agentId=' + encodeURIComponent(props.agentId),
  chatOptions,
);
const agent = computed(() => options.value?.agents.find((a) => a.id === props.agentId));
const address = computed(
  () =>
    window.location.origin + '/v1/agents/' + encodeURIComponent(agent.value?.slug ?? '') + '/chat',
);
const {
  data: rows,
  failure: historyError,
  readAgain: refresh,
} = useAnswer(() => path.value + '/live-config', history);
const create = ref(false);
watch(path, () => (create.value = false));
async function restored() {
  await Promise.all([readAgain(), refresh()]);
}
</script>
<template>
  <PageHead title="API access"
    ><span class="muted">{{ agent?.name }}</span>
    <template #actions
      ><button v-if="manage && agent" class="button primary" @click="create = true">
        Create key
      </button></template
    >
  </PageHead>
  <ChatTabs :project-id="projectId" :agent-id="agentId" />
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!options || !agent" />
  <template v-else>
    <div class="card page-actions address">
      <b>POST</b><code class="mono">{{ address }}</code
      ><CopyButton :text="address" />
    </div>
    <div :key="path" :class="manage ? 'columns' : 'column'">
      <div v-if="manage" class="column"><ApiSamples :address="address" :options="options" /></div>
      <div class="column">
        <ApiAccess v-if="manage" v-model="create" :root="root" :path="path" />
        <ApiLimits :path="path" :manage="manage" />
      </div>
    </div>
    <section class="card stack">
      <h2>Deployment history</h2>
      <ErrorNote v-if="historyError">{{ historyError }}</ErrorNote>
      <LoadingState v-else-if="!rows" />
      <p v-else-if="!rows.length" class="muted">No live config. Make a config live from Chat.</p>
      <DataTable v-else>
        <thead>
          <tr>
            <th>Version</th>
            <th>Status</th>
            <th>Config</th>
            <th>Deployed by</th>
            <th>Restore</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <th scope="row">{{ row.config.name }} v{{ row.config.version }}</th>
            <td>
              <StateBadge v-if="row.state === 'live'" tone="good">Live</StateBadge>
              <StateBadge v-else-if="row.config.reason" tone="warn">Unavailable</StateBadge>
              <StateBadge v-else tone="neutral">Previous</StateBadge>
            </td>
            <td>
              {{ row.config.harness }} × {{ row.config.model }} × memory
              {{ row.config.settings.memoryMode.replaceAll('_', ' ') }}
            </td>
            <td>{{ row.changedBy }}, {{ new Date(row.createdAt).toLocaleString() }}</td>
            <td>
              <span v-if="row.config.reason">{{ row.config.reason }}</span>
              <PublishConfig
                v-else-if="row.state === 'previous' && holds(session, 'config.live', projectId)"
                restore
                :root="root"
                :agent-id="agentId"
                :target="{ configVersionId: row.config.configVersionId }"
                @published="restored"
              />
            </td>
          </tr>
        </tbody>
      </DataTable>
    </section>
  </template>
</template>
<style scoped>
.address code {
  flex: 1;
  overflow-wrap: anywhere;
}
@media (min-width: 861px) {
  .columns {
    grid-template-columns: minmax(0, 1.6fr) minmax(340px, 1fr);
  }
}
</style>
