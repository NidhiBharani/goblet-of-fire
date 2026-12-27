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
const show = ref('archived');
const { data, failure } = useAnswer(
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
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <p v-else-if="!data.length" class="muted">No {{ show }} items.</p>
    <DataTable v-else :min-width="490" :max-rows="8">
      <thead>
        <tr>
          <th>Item</th>
          <th>Type</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in data" :key="item.kind + item.id">
          <th scope="row">{{ item.name }}</th>
          <td>{{ inWords(item.kind) }}</td>
          <td><ItemActions v-bind="item" list /></td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
