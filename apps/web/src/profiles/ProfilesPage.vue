<script setup lang="ts">
import ItemActions from '../project-settings/ItemActions.vue';
import { agentListSchema, agentSummarySchema } from '@goblet/api/agent';
import { profileListSchema } from '@goblet/api/profile';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import EmptyState from '../ui/EmptyState.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ListDetail from '../ui/ListDetail.vue';
import PageHead from '../ui/PageHead.vue';
import StateLine from '../ui/StateLine.vue';
import ProfileEditor from './ProfileEditor.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const {
  data: agents,
  failure: noAgents,
  retry: retryAgents,
  readAgain: reload,
} = useAnswer(() => root + '/agents', agentListSchema);
const {
  data: profiles,
  failure: noProfiles,
  retry,
  readAgain,
} = useAnswer(() => root + '/profiles', profileListSchema);
const selected = ref<string>();
const current = computed(
  () => profiles.value?.find((p) => p.id === selected.value) ?? profiles.value?.[0],
);
const profileName = (id: string) => profiles.value?.find((p) => p.id === id)?.name ?? 'None';
const creating = ref(false);
/** A save opens the editor anew. A version someone else saves leaves what is typed there. */
const saves = ref(0);
const name = ref('');
const profileId = ref('');
const { run, failure, busy } = useAction();
async function saved(id: string) {
  await readAgain();
  selected.value = id;
  creating.value = false;
  saves.value += 1;
}
function add() {
  return run(async () => {
    await callApi('POST', root + '/agents', {
      body: { name: name.value, profileId: profileId.value },
      answer: agentSummarySchema,
    });
    name.value = '';
    await reload();
  });
}
</script>
<template>
  <PageHead title="Agent profiles"
    ><span class="muted">The instructions, seed memory and skills each agent works with.</span>
    <template #actions
      ><button
        v-if="current && holds(session, 'profile.edit', projectId)"
        class="button primary"
        type="button"
        @click="creating = true"
      >
        New profile
      </button></template
    ></PageHead
  >
  <ErrorNote v-if="noAgents || noProfiles" what="Agent profiles" :retry="[retryAgents, retry]">{{
    noAgents || noProfiles
  }}</ErrorNote>
  <LoadingState v-else-if="!profiles || !agents" />
  <template v-else>
    <AppCard title="Agents">
      <DataTable :min-width="620"
        ><thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Behaviour profile</th>
            <th scope="col" class="number">Tasks</th>
            <th scope="col">Verdict of its own</th>
            <th scope="col"><span class="hidden-text">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in agents" :key="a.id">
            <th scope="row">{{ a.name }}</th>
            <td>
              <template v-if="a.profileId">{{ profileName(a.profileId) }}</template>
              <span v-else class="muted">None</span>
            </td>
            <td class="number">{{ a.taskCount }}</td>
            <td>
              <StateLine v-if="a.warning" tone="warn">Needs at least 10 main tasks</StateLine>
              <StateLine v-else tone="good">Possible when planned</StateLine>
            </td>
            <td>
              <ItemActions
                :project-id
                kind="agent"
                :id="a.id"
                :name="a.name"
                :owner-id="a.ownerId"
                list
              />
            </td>
          </tr></tbody
      ></DataTable>
      <form v-if="holds(session, 'agent.edit', projectId)" class="toolbar" @submit.prevent="add">
        <div class="field">
          <label for="agent-name">Agent name</label>
          <input id="agent-name" v-model.trim="name" required autocomplete="off" />
        </div>
        <div class="field">
          <label for="agent-profile">Behaviour profile</label>
          <select id="agent-profile" v-model="profileId" required>
            <option value="">None chosen</option>
            <option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
        </div>
        <button class="button" :disabled="busy || !name || !profileId">Add agent</button>
      </form>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </AppCard>
    <template v-if="current">
      <h2>Behaviour profiles</h2>
      <ListDetail
        label="Behaviour profiles"
        :items="profiles"
        :item-key="(p) => p.id"
        v-bind="creating ? {} : { selected: current }"
        @choose="
          selected = $event.id;
          creating = false;
        "
      >
        <template #item="{ item }"
          ><span
            ><b>{{ item.name }}</b> <span class="muted">Version {{ item.number }}</span></span
          ></template
        >
        <ProfileEditor
          :key="creating ? 'new' : current.id + '/' + saves"
          :project-id="projectId"
          :profiles="profiles"
          :source="current"
          :creating="creating"
          @saved="saved"
        />
      </ListDetail>
    </template>
    <EmptyState v-else title="No behaviour profiles"
      >Every profile is archived. Restore one to use it or to start a new one.</EmptyState
    >
  </template>
</template>
