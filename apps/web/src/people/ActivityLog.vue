<script setup lang="ts">
import { activityAction, activityPage } from '@goblet/api/platform';
import { computed, reactive, ref, watch } from 'vue';
import { people } from '../access/answers';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { inWords } from '../ui/words';

const props = defineProps<{ recent?: boolean }>();
const filters = reactive({ person: '', action: '', from: '', to: '' });
const pages = ref<string[]>([]);
watch(
  filters,
  () => {
    pages.value = [];
  },
  { flush: 'sync' },
);
const { data: accounts } = useAnswer(() => '/accounts', people);
const path = computed(() => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const cursor = pages.value.at(-1);
  if (cursor) params.set('before', cursor);
  return '/activity' + (params.size ? '?' + params.toString() : '');
});
const { data, failure } = useAnswer(() => path.value, activityPage);
const entries = computed(() =>
  props.recent ? data.value?.entries.slice(0, 5) : data.value?.entries,
);
</script>
<template>
  <PageHead v-if="!recent" title="Activity log" />
  <AppCard :title="recent ? 'Recent activity' : 'Activity'">
    <template v-if="recent" #aside
      ><RouterLink class="link" to="/people/activity">View all</RouterLink></template
    >
    <div v-if="!recent" class="toolbar">
      <FormField v-slot="{ field }" label="Person"
        ><select v-model="filters.person" v-bind="field">
          <option value="">Everyone</option>
          <option v-for="person in accounts" :key="person.id" :value="person.id">
            {{ person.name }}
          </option>
        </select></FormField
      >
      <FormField v-slot="{ field }" label="Action"
        ><select v-model="filters.action" v-bind="field">
          <option value="">All actions</option>
          <option v-for="action in activityAction.options" :key="action" :value="action">
            {{ inWords(action) }}
          </option>
        </select></FormField
      >
      <FormField v-slot="{ field }" label="From (UTC)"
        ><input v-model="filters.from" type="date" v-bind="field"
      /></FormField>
      <FormField v-slot="{ field }" label="To (UTC)"
        ><input v-model="filters.to" type="date" v-bind="field"
      /></FormField>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!entries" />
    <p v-else-if="!entries.length" class="muted">No matching activity.</p>
    <DataTable v-else :min-width="480">
      <thead>
        <tr>
          <th>Time</th>
          <th>Person</th>
          <th>Action</th>
          <th>Target</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in entries" :key="entry.id">
          <td>{{ showMoment(entry.at) }}</td>
          <td>{{ entry.personName }}</td>
          <td>{{ inWords(entry.action) }}</td>
          <td>
            {{ entry.targetName }}
            <p v-if="entry.detail" class="muted">{{ entry.detail }}</p>
          </td>
        </tr>
      </tbody></DataTable
    >
    <div v-if="!recent" class="page-actions">
      <button v-if="pages.length" class="button" @click="pages.pop()">Newer</button>
      <button v-if="data?.before" class="button" @click="pages.push(data.before)">Older</button>
    </div>
  </AppCard>
</template>
