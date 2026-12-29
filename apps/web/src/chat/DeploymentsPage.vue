<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import { showCost } from '../trials/trace-figures';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { inWords } from '../ui/words';
import ChatTabs from './ChatTabs.vue';
import DeploymentDialog from './DeploymentDialog.vue';
import { deployments, selection, channelName, type Edit } from './deployments';

const props = defineProps<{ projectId: string; channel: 'chat' | 'api' }>();
const root = '/projects/' + props.projectId;
const route = useRoute();
const session = useSession();
const publish = computed(() => holds(session.value, 'config.live', props.projectId));
const manage = computed(() => holds(session.value, 'api.manage', props.projectId));
const { data, failure, retry, readAgain } = useAnswer(() => root + '/deployments', deployments);
const rows = computed(() =>
  data.value
    ?.filter((d) => d.channel === props.channel)
    .map((d) => ({ ...d, current: selection(d) })),
);
const selectedId = ref(route.query['deployment']);
const selected = computed(() => rows.value?.find((d) => d.id === selectedId.value));
const edit = ref<Edit>();
function openDeployment(row: NonNullable<typeof selected.value>) {
  selectedId.value = row.id;
  if (publish.value) edit.value = { kind: 'Switch versions', row };
  else if (manage.value) edit.value = { kind: 'Edit limits', row };
}

const notice = ref('');
watch(
  () => route.fullPath,
  () => {
    edit.value =
      publish.value && route.query['modelConfigVersionId'] && route.query['harnessConfigVersionId']
        ? { kind: 'New deployment' }
        : undefined;
    selectedId.value = route.query['deployment'];
    notice.value = '';
  },
  { immediate: true },
);
async function saved(id: string) {
  edit.value = undefined;
  await readAgain();
  selectedId.value = id;
  notice.value = 'Deployment saved.';
}
</script>
<template>
  <PageHead :title="channelName(channel) + ' Deployments'">
    <template #actions
      ><button v-if="publish" class="button primary" @click="edit = { kind: 'New deployment' }">
        New deployment
      </button></template
    >
  </PageHead>
  <ChatTabs :project-id="projectId" />
  <ErrorNote v-if="failure" what="Deployments" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!rows" />
  <EmptyState v-else-if="!rows.length" title="No deployments">
    Select a saved model and harness to create a {{ channelName(channel) }} deployment.
  </EmptyState>
  <template v-else>
    <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
    <AppCard>
      <DataTable :min-width="780">
        <thead>
          <tr>
            <th scope="col">Deployment</th>
            <th scope="col">Status</th>
            <th scope="col">Model and harness</th>
            <th scope="col">Limits</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="d in rows" :key="d.id">
            <th scope="row">
              <button type="button" class="link name" @click="openDeployment(d)">
                {{ d.name }}
              </button>
              <p>
                <RouterLink
                  v-if="d.channel === 'chat' && holds(session, 'chat.use', projectId)"
                  class="link"
                  :to="{ path: root + '/chat', query: { deployment: d.id } }"
                  >Chat</RouterLink
                >
                <RouterLink
                  v-else-if="d.channel === 'api' && manage"
                  class="link"
                  :to="root + '/deployments/' + d.id + '/api'"
                  >API access</RouterLink
                >
                <span v-else class="muted">{{ channelName(d.channel) }}</span>
              </p>
            </th>
            <td>
              <StateBadge v-if="d.enabled" tone="good" sign="live">Enabled</StateBadge
              ><StateBadge v-else tone="neutral">Disabled</StateBadge>
            </td>
            <td>
              <template v-if="d.current?.version">
                <span>{{ d.current.version.name }}</span>
                <p v-if="d.current.version.archived" class="muted">
                  Archived. Switch to available versions.
                </p>
                <p v-else-if="!d.evaluated"><StateBadge tone="warn">Not evaluated</StateBadge></p>
              </template>
              <span v-else class="muted">No version selected</span>
            </td>
            <td>
              {{ d.callsPerMinute }}/min · {{ showCost(d.dailySpendUsd) }}/day
              <p v-if="d.sharedAllowance" class="muted">
                Shared Chat and API cap of
                {{ showCost(d.sharedAllowance.dailySpendUsd) }}/day also applies.
              </p>
            </td>
            <td>
              <div class="page-actions">
                <button
                  v-if="publish"
                  class="link"
                  @click="edit = { kind: 'Switch versions', row: d }"
                >
                  Switch versions
                </button>
                <button
                  v-if="publish && d.enabled"
                  class="link"
                  @click="edit = { kind: 'Disable deployment', row: d }"
                >
                  Disable
                </button>
                <button
                  v-else-if="
                    publish &&
                    d.configVersionId &&
                    !d.current?.unresolved &&
                    !d.current?.version?.archived
                  "
                  class="link"
                  @click="edit = { kind: 'Enable deployment', row: d }"
                >
                  Enable
                </button>
                <button v-if="manage" class="link" @click="edit = { kind: 'Edit limits', row: d }">
                  Edit limits
                </button>
                <button
                  class="link"
                  :aria-pressed="selected?.id === d.id"
                  @click="selectedId = d.id"
                >
                  History
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <AppCard v-if="selected" title="Deployment history">
      <template #aside>{{ selected.name }} · {{ channelName(selected.channel) }}</template>
      <p v-if="!selected.changes.length" class="muted">No changes recorded.</p>
      <DataTable v-else :min-width="720">
        <thead>
          <tr>
            <th scope="col">Change</th>
            <th scope="col">Model and harness</th>
            <th scope="col">Changed by</th>
            <th scope="col">Time</th>
            <th scope="col"><span class="hidden-text">Restore</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in selected.changes" :key="c.id">
            <th scope="row">
              {{ c.action === 'limits' ? 'Limits changed' : inWords(c.action) }}
              <p v-if="c.callsPerMinute && c.dailySpendUsd !== null" class="muted">
                {{ c.callsPerMinute }}/min · {{ showCost(c.dailySpendUsd) }}/day
              </p>
            </th>
            <td>
              {{ c.version?.name ?? 'No versions' }}
              <p v-if="c.version?.archived" class="muted">Archived</p>
            </td>
            <td>{{ c.changedBy }}</td>
            <td>{{ showMoment(c.createdAt) }}</td>
            <td>
              <button
                v-if="
                  publish &&
                  c.version &&
                  !c.version.archived &&
                  !c.unresolved &&
                  c.configVersionId !== selected.configVersionId &&
                  ['published', 'created', 'switched', 'restored'].includes(c.action)
                "
                class="link"
                @click="edit = { kind: 'Restore versions', row: selected, change: c }"
              >
                Restore
              </button>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
  </template>
  <DeploymentDialog
    v-if="edit"
    :project-id
    :root
    :edit
    :channel
    @close="edit = undefined"
    @saved="saved"
  >
    <ItemActions
      v-if="publish && 'row' in edit && edit.kind === 'Switch versions'"
      :id="edit.row.id"
      :project-id
      kind="deployment"
      :name="edit.row.name"
      :owner-id="edit.row.ownerId"
      :running="edit.row.enabled"
      list
      @changed="edit = undefined"
      @removed="
        edit = undefined;
        notice = '';
      "
    />
  </DeploymentDialog>
</template>
