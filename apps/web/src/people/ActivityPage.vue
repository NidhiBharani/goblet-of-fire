<script setup lang="ts">
import { activityAction, activityPage } from '@goblet/api/platform';
import { computed, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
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
import { detailOf } from './activity-words';

defineProps<{ projectId: string }>();
const filters = reactive({ person: '', action: '', from: '', to: '' });
/** The last entry of each page before the open one, so that Newer can go back. */
const cursors = ref<string[]>([]);
watch(
  filters,
  () => {
    cursors.value = [];
  },
  { flush: 'sync' },
);
const { data: accounts } = useAnswer(() => '/accounts', people);
const path = computed(() => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const cursor = cursors.value.at(-1);
  if (cursor) params.set('before', cursor);
  return '/activity' + (params.size ? '?' + params.toString() : '');
});
const { data, failure, retry } = useAnswer(() => path.value, activityPage);
</script>

<template>
  <PageHead title="Activity log">
    <template #breadcrumb
      ><RouterLink :to="`/projects/${projectId}/people`">People</RouterLink> / Activity
      log</template
    >
    <span class="muted">Every project. Entries cannot be changed or removed.</span>
  </PageHead>
  <AppCard title="Activity">
    <div class="fields filters">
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
    <ErrorNote v-if="failure" what="Activity" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <p v-else-if="!data.entries.length" class="muted">No matching activity</p>
    <DataTable v-else :min-width="620" fixed>
      <thead>
        <tr>
          <th scope="col" class="time">Time</th>
          <th scope="col">Person</th>
          <th scope="col">Action</th>
          <th scope="col">Target</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="entry in data.entries" :key="entry.id">
          <td>
            <time :datetime="entry.at">{{ showMoment(entry.at) }}</time>
          </td>
          <td>{{ entry.personName }}</td>
          <td>{{ inWords(entry.action) }}</td>
          <td class="target">
            {{ entry.targetKind === 'assignment' ? inWords(entry.targetName) : entry.targetName }}
          </td>
          <td>{{ detailOf(entry) }}</td>
        </tr>
      </tbody></DataTable
    >
    <div v-if="cursors.length || data?.before" class="page-actions">
      <button class="button" :disabled="!cursors.length" @click="cursors.pop()">Newer</button>
      <button
        class="button"
        :disabled="!data?.before"
        @click="data?.before && cursors.push(data.before)"
      >
        Older
      </button>
    </div>
  </AppCard>
</template>

<style scoped>
.filters {
  --field-width: 130px;
}

.time {
  width: 150px;
}

.target {
  overflow-wrap: anywhere;
}
</style>
