<script setup lang="ts">
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import FormField from '../ui/FormField.vue';
import SavedConfig from './SavedConfig.vue';
import ModelEditor from './ModelEditor.vue';
import HarnessEditor from './HarnessEditor.vue';
import LibraryActions from './LibraryActions.vue';
import SettingChanges from './SettingChanges.vue';
import { pin, titles, type Version, type Library } from './library';

const props = defineProps<{
  projectId: string;
  kind: Library;
  version: Version;
  latest: Version;
  versions: Version[];
}>();
const origin = computed(() =>
  props.versions.find((v) => v.versionId === props.version.startedFromId),
);
const author = ref('');
const authors = computed(() => new Map(props.versions.map((v) => [v.savedById, v.savedByName])));
const history = computed(() =>
  props.versions.filter((v) => !author.value || v.savedById === author.value),
);
const comparison = ref(
  props.versions.find((v) => v.versionId !== props.version.versionId)?.versionId,
);
const compared = computed(() => props.versions.find((v) => v.versionId === comparison.value));
const session = useSession();
const editable = computed(
  () => !props.version.archivedAt && holds(session.value, 'config.edit', props.projectId),
);
const project = '/projects/' + props.projectId;
const root = project + '/' + props.kind;
const path = root + '/' + props.version.configId + '/';
const selection = computed(() =>
  'model' in props.version
    ? { modelConfigVersionId: props.version.versionId }
    : { harnessConfigVersionId: props.version.versionId },
);
</script>
<template>
  <PageHead :title="version.name">
    <template #breadcrumb
      ><RouterLink :to="root">{{ titles[kind] }}</RouterLink></template
    >
    <template #state
      ><StateBadge v-if="version.archivedAt" tone="neutral" sign="over">Archived</StateBadge
      ><StateBadge v-else-if="version.disabled" tone="warn">Disabled</StateBadge></template
    >
    <span class="muted">Version {{ version.number }}</span>
    <template #actions
      ><div class="page-actions">
        <LibraryActions
          :id="version.configId"
          :project-id
          :kind
          :name="version.name"
          :version-id="version.versionId"
          :number="version.number"
          :owner-id="version.ownerId"
          :archived-at="version.archivedAt"
          :disabled="version.disabled"
          :has-resources="
            'harness' in version &&
            !!(version.settings.skillVersionIds.length || version.settings.seedMemoryVersionId)
          "
        />
        <RouterLink
          v-if="!version.archivedAt && !version.disabled && holds(session, 'chat.use', projectId)"
          class="button"
          :to="{ path: project + '/playground', query: selection }"
          >Open in Playground</RouterLink
        >
      </div></template
    >
  </PageHead>
  <template v-if="editable">
    <ModelEditor v-if="'model' in version" :project-id :root :source="version" :latest />
    <HarnessEditor v-else :project-id :root :source="version" :latest />
  </template>
  <details v-if="editable" class="snapshot">
    <summary>
      Saved settings · Version {{ version.number }} · {{ showMoment(version.createdAt) }}
    </summary>
    <SavedConfig :project-id :version :origin />
  </details>
  <SavedConfig v-else show-warning :project-id :version :origin />
  <AppCard title="Version history" flush>
    <template v-if="authors.size > 1" #aside>
      <FormField v-slot="{ field }" label="Author">
        <select v-bind="field" v-model="author">
          <option value="">All authors</option>
          <option v-for="[id, name] in authors" :key="id" :value="id">{{ name }}</option>
        </select>
      </FormField>
    </template>
    <DataTable :min-width="600" :max-rows="8">
      <thead>
        <tr>
          <th scope="col">Version</th>
          <th scope="col">{{ kind === 'model-configs' ? 'Model entry' : 'Harness build' }}</th>
          <th scope="col">Change note</th>
          <th scope="col">Author</th>
          <th scope="col">Saved</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="v in history" :key="v.versionId">
          <th scope="row">
            <StateBadge v-if="v.versionId === version.versionId" tone="good"
              >Version {{ v.number }}</StateBadge
            >
            <RouterLink v-else class="name" :to="path + v.versionId"
              >Version {{ v.number }}</RouterLink
            >
          </th>
          <td>{{ pin(v) }}</td>
          <td>{{ v.note }}</td>
          <td>{{ v.savedByName }}</td>
          <td>{{ showMoment(v.createdAt) }}</td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <AppCard v-if="versions.length > 1" title="Version comparison">
    <template #aside>
      <FormField v-slot="{ field }" label="Compare with">
        <select v-bind="field" v-model="comparison">
          <option
            v-for="item in versions.filter((v) => v.versionId !== version.versionId)"
            :key="item.versionId"
            :value="item.versionId"
          >
            Version {{ item.number }}
          </option>
        </select>
      </FormField>
    </template>
    <SettingChanges
      v-if="compared"
      :project-id
      :from="version"
      :to="{ settings: compared.settings, pin: pin(compared), number: compared.number }"
    />
  </AppCard>
</template>
<style scoped>
.snapshot summary {
  cursor: pointer;
  color: var(--muted);
  font-weight: 500;
}
.snapshot[open] summary {
  margin-bottom: 10px;
}
</style>
