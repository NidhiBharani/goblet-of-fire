<script setup lang="ts">
import { itemAnswer } from '@goblet/api/platform';
import FormField from '../ui/FormField.vue';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { inWords } from '../ui/words';
import ItemActions from './ItemActions.vue';

const props = defineProps<{ projectId: string }>();
const show = ref<'active' | 'disabled' | 'archived' | 'unused'>('archived');
const search = ref('');
const explanation = {
  active: 'Available items in this project.',
  disabled: 'Unavailable for new work. Enable an item to use it again.',
  archived: 'Hidden from lists and new work. Their results stay.',
  unused: 'No result, chat or other work depends on these.',
};
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/items?show=' + show.value,
  itemAnswer.array(),
);
const filtered = computed(() =>
  data.value?.filter((item) =>
    (item.name + ' ' + inWords(item.kind))
      .toLowerCase()
      .includes(search.value.trim().toLowerCase()),
  ),
);
</script>
<template>
  <AppCard title="Archive and cleanup">
    <template #aside
      ><ChoiceButtons
        :chosen="show"
        :choices="[
          { value: 'active', name: 'Active' },
          { value: 'disabled', name: 'Disabled' },
          { value: 'archived', name: 'Archived' },
          { value: 'unused', name: 'Unused' },
        ]"
        @choose="show = $event"
    /></template>
    <p class="muted">
      {{ explanation[show] }}
    </p>
    <FormField v-if="data?.length || search" v-slot="{ field }" label="Search by name or type">
      <input v-bind="field" v-model="search" type="search" />
    </FormField>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <p v-else-if="!data.length">No {{ show }} items</p>
    <p v-else-if="!filtered?.length">No matching items</p>
    <DataTable v-else :min-width="580" :max-rows="8">
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Type</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in filtered" :key="item.kind + item.id">
          <th scope="row">
            <RouterLink
              v-if="item.channel && !item.archivedAt"
              class="name"
              :to="{
                path: '/projects/' + projectId + '/' + item.channel + '-deployments',
                query: { deployment: item.id },
              }"
              >{{ item.name }}</RouterLink
            >
            <RouterLink
              v-else-if="item.kind === 'model_config' || item.kind === 'harness_config'"
              class="name"
              :to="
                '/projects/' +
                projectId +
                '/' +
                (item.kind === 'model_config' ? 'model-configs' : 'harness-configs') +
                '/' +
                item.id
              "
              >{{ item.name }}</RouterLink
            >
            <template v-else>{{ item.name }}</template>
          </th>
          <td>
            {{
              item.channel
                ? (item.channel === 'api' ? 'API' : 'Chat') + ' deployment'
                : inWords(item.kind)
            }}
          </td>
          <td>
            <ItemActions
              :id="item.id"
              :project-id="projectId"
              :kind="item.kind"
              :name="item.name"
              :owner-id="item.ownerId"
              :archived-at="item.archivedAt"
              :disabled="item.disabled"
              :running="!!item.running"
              list
            />
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
