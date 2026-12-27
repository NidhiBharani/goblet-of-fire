<script setup lang="ts">
import { agentListSchema, agentSummarySchema } from '@goblet/api/agent';
import { profileListSchema } from '@goblet/api/profile';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ListDetail from '../ui/ListDetail.vue';
import PageHead from '../ui/PageHead.vue';
import ProfileEditor from './ProfileEditor.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId;
const session = useSession();
const {
  data: agents,
  failure: noAgents,
  readAgain: reload,
} = useAnswer(() => root + '/agents', agentListSchema);
const {
  data: profiles,
  failure: noProfiles,
  readAgain,
} = useAnswer(() => root + '/profiles', profileListSchema);
const selected = ref<string>();
const current = computed(
  () => profiles.value?.find((p) => p.id === selected.value) ?? profiles.value?.[0],
);
const creating = ref(false);
const name = ref('');
const profileId = ref('');
const { run, failure, busy } = useAction();
async function saved(id: string) {
  await readAgain();
  selected.value = id;
  creating.value = false;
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
    ><template #actions
      ><button
        v-if="holds(session, 'profile.edit', projectId)"
        class="button primary"
        @click="creating = true"
      >
        New profile
      </button></template
    ></PageHead
  >
  <ErrorNote v-if="noAgents || noProfiles">{{ noAgents || noProfiles }}</ErrorNote>
  <LoadingState v-else-if="!profiles || !agents" />
  <template v-else>
    <section class="card stack">
      <h2>Agents</h2>
      <DataTable
        ><thead>
          <tr>
            <th>Agent</th>
            <th>Behaviour profile</th>
            <th>Tasks</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="a in agents" :key="a.id">
            <th scope="row">{{ a.name }}</th>
            <td>{{ profiles.find((p) => p.id === a.profileId)?.name ?? 'None' }}</td>
            <td>{{ a.taskCount }}</td>
            <td class="muted">{{ a.warning ?? 'Eligible if planned' }}</td>
          </tr>
        </tbody></DataTable
      >
      <form
        v-if="holds(session, 'agent.edit', projectId)"
        class="page-actions"
        @submit.prevent="add"
      >
        <input
          v-model.trim="name"
          required
          class="input"
          aria-label="Agent name"
          placeholder="Agent name"
        />
        <select v-model="profileId" required aria-label="Agent profile">
          <option value="">Choose profile</option>
          <option v-for="p in profiles" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
        <button class="button" :disabled="busy || !name || !profileId">Add agent</button
        ><ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      </form>
    </section>
    <h2>Behaviour profiles</h2>
    <ListDetail
      v-if="current"
      label="Behaviour profiles"
      :items="profiles"
      :item-key="(p) => p.id"
      :selected="current"
      @choose="
        selected = $event.id;
        creating = false;
      "
    >
      <template #item="{ item }">{{ item.name }} · v{{ item.number }}</template>
      <ProfileEditor
        :key="creating ? 'new' : current.versionId"
        :project-id="projectId"
        :profiles="profiles"
        :source="current"
        :creating="creating"
        @saved="saved"
      />
    </ListDetail>
  </template>
</template>
