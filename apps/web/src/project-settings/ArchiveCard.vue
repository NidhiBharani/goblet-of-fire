<script setup lang="ts">
import { itemAnswer } from '@goblet/api/platform';
import { ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { inWords } from '../ui/words';
import ItemActions from './ItemActions.vue';

const props = defineProps<{ projectId: string }>();
const show = ref<'archived' | 'unused'>('archived');
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/items?show=' + show.value,
  itemAnswer.array(),
);
</script>
<template>
  <AppCard title="Archive and cleanup">
    <template #aside
      ><ChoiceButtons
        :chosen="show"
        :choices="[
          { value: 'archived', name: 'Archived' },
          { value: 'unused', name: 'Unused' },
        ]"
        @choose="show = $event"
    /></template>
    <p class="muted">
      {{
        show === 'archived'
          ? 'Hidden from lists and new work. Their results stay.'
          : 'No result, chat or other work depends on these.'
      }}
    </p>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <p v-else-if="!data.length">No {{ show }} items</p>
    <DataTable v-else :min-width="490" :max-rows="8">
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Type</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in data" :key="item.kind + item.id">
          <th scope="row">{{ item.name }}</th>
          <td>{{ inWords(item.kind) }}</td>
          <td>
            <ItemActions
              :id="item.id"
              :project-id="projectId"
              :kind="item.kind"
              :name="item.name"
              :owner-id="item.ownerId"
              :archived-at="item.archivedAt"
              list
            />
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
