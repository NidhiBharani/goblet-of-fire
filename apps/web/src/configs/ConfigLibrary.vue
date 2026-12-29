<script setup lang="ts">
import ItemMenu from '../project-settings/ItemMenu.vue';
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { showDayOf } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import LibraryArchive from './LibraryArchive.vue';
import { pin, singular, titles, versionSchema, type Library } from './library';
const props = defineProps<{ projectId: string; kind: Library }>();
const session = useSession();
const path = computed(() => '/projects/' + props.projectId + '/' + props.kind);
const { data, failure, retry } = useAnswer(() => path.value, versionSchema.array());
const search = ref('');
watch(path, () => (search.value = ''));
const found = computed(() =>
  data.value?.filter((v) =>
    [v.name, pin(v), v.note].some((s) =>
      s.toLowerCase().includes(search.value.trim().toLowerCase()),
    ),
  ),
);
</script>
<template>
  <PageHead :title="titles[kind]">
    <span class="muted">{{
      kind === 'model-configs'
        ? 'Model entries and per-call settings'
        : 'Harness builds, instructions and trial budgets'
    }}</span>
    <template #actions>
      <LibraryArchive :key="path" :project-id :kind />
      <RouterLink
        v-if="holds(session, 'config.edit', projectId)"
        class="button primary"
        :to="path + '/new'"
        >New {{ singular[kind] }}</RouterLink
      >
    </template>
  </PageHead>
  <ErrorNote v-if="failure" :what="titles[kind]" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!data.length" :title="'No ' + singular[kind] + 's yet'">
    {{
      kind === 'model-configs'
        ? 'Save a model entry version with its generation settings to reuse it across harnesses.'
        : 'Save a build with its defaults or add instructions, skills and seed memory.'
    }}
  </EmptyState>
  <AppCard v-else title="Latest versions">
    <template #aside>{{ counted(data.length, singular[kind]) }}</template>
    <FormField v-slot="{ field }" label="Search"
      ><input
        v-bind="field"
        v-model="search"
        type="search"
        placeholder="Name, version details or change note"
    /></FormField>
    <DataTable v-if="found?.length" :min-width="570">
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Version</th>
          <th scope="col">{{ kind === 'model-configs' ? 'Model entry' : 'Harness build' }}</th>
          <th scope="col">Change note</th>
          <th scope="col">Saved</th>
          <th scope="col"><span class="hidden-text">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="v in found" :key="v.configId">
          <th scope="row">
            <RouterLink class="name" :to="path + '/' + v.configId + '/' + v.versionId">{{
              v.name
            }}</RouterLink>
          </th>
          <td>v{{ v.number }}<StateLine v-if="v.disabled" tone="warn">Disabled</StateLine></td>
          <td>
            {{ pin(v) }}<StateLine v-if="v.warning" tone="warn">{{ v.warning }}</StateLine>
          </td>
          <td>{{ v.note }}</td>
          <td>{{ showDayOf(v.createdAt) }}</td>
          <td>
            <ItemMenu
              :id="v.configId"
              :kind="kind === 'model-configs' ? 'model_config' : 'harness_config'"
              :name="v.name"
              :project-id
              :disabled="v.disabled"
              :owner-id="v.ownerId"
              :edit-path="
                holds(session, 'config.edit', projectId)
                  ? path + '/' + v.configId + '/' + v.versionId + '/edit'
                  : undefined
              "
            />
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p v-else class="muted">
      No matches. <button type="button" class="link" @click="search = ''">Clear search</button>
    </p>
  </AppCard>
</template>
