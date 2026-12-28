<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import CopyButton from '../ui/CopyButton.vue';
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
import PublishConfig from './PublishConfig.vue';
import { madeOf } from './setup';
import { showMoment } from '../experiments/show-moment';

const props = defineProps<{ projectId: string; agentId: string }>();
const session = useSession();
const manage = computed(() => holds(session.value, 'api.manage', props.projectId));
const root = '/projects/' + props.projectId;
const path = computed(() => root + '/agents/' + props.agentId);
const {
  data: options,
  failure,
  retry,
  readAgain,
} = useAnswer(
  () => root + '/chat-options?agentId=' + encodeURIComponent(props.agentId),
  chatOptions,
);
const agent = computed(() => options.value?.agents.find((a) => a.id === props.agentId));
const address = computed(
  () =>
    window.location.origin +
    '/api/v1/agents/' +
    encodeURIComponent(agent.value?.slug ?? '') +
    '/chat',
);
const {
  data: rows,
  failure: historyError,
  readAgain: refresh,
  retry: retryRows,
} = useAnswer(() => path.value + '/live-config', history);
const create = ref(false);
watch(path, () => {
  create.value = false;
  madeLive.value = '';
  notMadeLive.value = undefined;
});
const madeLive = ref('');
const notMadeLive = ref<string>();
async function restored(notice: string) {
  madeLive.value = notice;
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
  <ErrorNote v-if="failure" what="API access" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!options || !agent" />
  <template v-else>
    <section class="card address" aria-label="API address">
      <span class="mono"
        >POST <code class="mono">{{ address }}</code></span
      ><CopyButton :text="address" />
    </section>
    <div :key="path" :class="manage ? 'columns' : 'column'">
      <div v-if="manage" class="column"><ApiSamples :address="address" :options="options" /></div>
      <div class="column">
        <ApiAccess
          v-if="manage"
          v-model="create"
          :root="root"
          :path="path"
          :may-detail="holds(session, 'chat.details', projectId)"
        />
        <ApiLimits :path="path" :manage="manage" />
      </div>
    </div>
    <AppCard title="Deployment history">
      <ErrorNote v-if="historyError || notMadeLive" :retry="retryRows">{{
        historyError || notMadeLive
      }}</ErrorNote>
      <AppNote v-else-if="madeLive" tone="good" announce>{{ madeLive }}</AppNote>
      <LoadingState v-if="!rows && !historyError" />
      <p v-else-if="rows && !rows.length" class="muted">
        No live config. Make a config live from Chat.
      </p>
      <DataTable v-else-if="rows" :min-width="760">
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Status</th>
            <th scope="col">Config</th>
            <th scope="col">Deployed by</th>
            <th scope="col"><span class="hidden-text">Restore</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <th scope="row">{{ row.config.name }} v{{ row.config.version }}</th>
            <td>
              <StateBadge v-if="row.state === 'live'" tone="good" sign="live">Live</StateBadge>
              <StateBadge v-else-if="row.config.reason" tone="neutral" sign="locked"
                >Unavailable</StateBadge
              >
              <StateBadge v-else tone="neutral">Previous</StateBadge>
            </td>
            <td>{{ madeOf(row.config) }}</td>
            <td>{{ row.changedBy }}, {{ showMoment(row.createdAt) }}</td>
            <td>
              <span v-if="row.config.reason" class="muted">{{ row.config.reason }}</span>
              <PublishConfig
                v-else-if="row.state === 'previous' && holds(session, 'config.live', projectId)"
                restore
                :root="root"
                :agent-id="agentId"
                :target="{ configVersionId: row.config.configVersionId }"
                @published="(_, notice) => restored(notice)"
                @failed="notMadeLive = $event"
              />
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
  </template>
</template>
<style scoped>
.address {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 8px 7px 14px;
}
/* The access table has a column for keys, which two thirds and a third leave no room for. */
@media (min-width: 861px) {
  .columns {
    grid-template-columns: minmax(0, 1fr) minmax(0, 400px);
  }
}
code {
  overflow-wrap: anywhere;
}
</style>
