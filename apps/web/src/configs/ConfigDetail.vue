<script setup lang="ts">
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { useResources } from './resources';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LibraryActions from './LibraryActions.vue';
import SettingChanges from './SettingChanges.vue';
import { harnessName } from '../ui/words';
import { harnessValues, modelValues, pin, titles, type Version, type Library } from './library';

const props = defineProps<{
  projectId: string;
  kind: Library;
  version: Version;
  versions: Version[];
}>();
const { resourceName, failure, retry } = useResources(
  props.projectId,
  'harness' in props.version,
  true,
);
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
        <RouterLink
          v-if="!version.archivedAt && holds(session, 'config.edit', projectId)"
          class="button primary"
          :to="path + version.versionId + '/edit'"
          >New version</RouterLink
        >
      </div></template
    >
  </PageHead>
  <AppNote v-if="version.warning" tone="warn">{{ version.warning }}</AppNote>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <div class="columns">
    <AppCard v-if="'model' in version" title="Model settings">
      <dl class="values">
        <dt>Model</dt>
        <dd>{{ version.model }}</dd>
        <dt>Model entry</dt>
        <dd>Version {{ version.modelEntryNumber }}</dd>
        <dt>Real model</dt>
        <dd>{{ version.realModel ?? 'Unknown' }}</dd>
        <template v-for="(value, label) in modelValues(version.settings)" :key="label"
          ><dt>{{ label }}</dt>
          <dd>{{ value }}</dd></template
        >
      </dl>
    </AppCard>
    <AppCard v-else title="Harness settings">
      <dl class="values">
        <dt>Harness</dt>
        <dd>{{ harnessName(version.harness.name) }}</dd>
        <dt>Harness version</dt>
        <dd>{{ version.harness.version }}</dd>
        <template
          v-for="(value, label) in harnessValues(version.settings, resourceName)"
          :key="label"
          ><dt>{{ label }}</dt>
          <dd>{{ value }}</dd></template
        >
      </dl>
    </AppCard>
    <AppCard title="This version">
      <dl class="values">
        <dt>Change note</dt>
        <dd>{{ version.note }}</dd>
        <template v-if="origin">
          <dt>Based on</dt>
          <dd>Version {{ origin.number }}</dd>
        </template>
        <dt>Saved</dt>
        <dd>{{ showMoment(version.createdAt) }}</dd>
      </dl>
    </AppCard>
  </div>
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
.values {
  --label-width: 134px;
}
</style>
