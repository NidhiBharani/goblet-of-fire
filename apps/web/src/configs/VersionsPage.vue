<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FilterPills from '../ui/FilterPills.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import { changes, shown, useCoverage } from './coverage';
import VersionResult from './VersionResult.vue';
import PlanSelection from './PlanSelection.vue';
import VersionComparison from './VersionComparison.vue';
const props = defineProps<{ projectId: string; versionId: string }>();
const session = useSession();
const root = '/projects/' + props.projectId + '/configs/';
const { data, failure } = useCoverage(props.projectId);
const current = computed(() => data.value?.versions.find((v) => v.versionId === props.versionId));
const versions = computed(
  () => data.value?.versions.filter((v) => v.configId === current.value?.configId) ?? [],
);
const author = ref('');
const category = ref('All');
const authors = computed(() =>
  Array.from(
    new Map(versions.value.map((v) => [v.savedById ?? 'platform', v.author ?? 'Platform'])),
  ),
);
function categories(v: CoverageVersion) {
  if (v.number === 1) return ['Model', 'Harness', 'Settings'];
  const parts = changes(v, versions.value).map((d) =>
    d.part === 'model'
      ? 'Model'
      : d.part === 'harness' || d.part === 'harnessVersion'
        ? 'Harness'
        : 'Settings',
  );
  return parts.length ? [...new Set(parts)] : ['Settings'];
}
const filtered = computed(() =>
  versions.value.filter(
    (v) =>
      (!author.value || (v.savedById ?? 'platform') === author.value) &&
      (category.value === 'All' || categories(v).includes(category.value)),
  ),
);
const leftId = ref('');
const rightId = ref('');
const left = computed(
  () => versions.value.find((v) => v.versionId === leftId.value) ?? versions.value[1],
);
const right = computed(
  () => versions.value.find((v) => v.versionId === rightId.value) ?? versions.value[0],
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!current" title="Version unavailable" />
  <template v-else>
    <PageHead :title="current.name"
      ><template #breadcrumb
        ><RouterLink :to="root.slice(0, -1)">Configs</RouterLink> / {{ current.name }}</template
      ><span class="muted">{{ versions.length }} versions</span></PageHead
    >
    <PageTabs label="Config"
      ><RouterLink :to="root + versionId">Settings</RouterLink
      ><RouterLink :to="root + versionId + '/versions'">Versions</RouterLink></PageTabs
    >
    <section class="card stack">
      <div class="page-head">
        <h2>Version history</h2>
        <AwaitingDiagnosisFilter :count="data.awaitingDiagnosis" />
      </div>
      <div class="page-actions">
        <FilterPills
          label="Category"
          :choices="
            ['All', 'Model', 'Harness', 'Settings'].map((id) => ({
              id,
              name: id,
              pressed: category === id,
            }))
          "
          @choose="category = $event"
        />
        <select v-model="author" aria-label="Author">
          <option value="">All authors</option>
          <option v-for="[id, name] in authors" :key="id" :value="id">{{ name }}</option>
        </select>
      </div>
      <EmptyState v-if="!filtered.length" title="No matching versions"
        ><button
          class="button"
          @click="
            category = 'All';
            author = '';
          "
        >
          Clear filters
        </button></EmptyState
      >
      <DataTable v-else :min-width="850"
        ><thead>
          <tr>
            <th>Version</th>
            <th>Category</th>
            <th>Change</th>
            <th>Reason</th>
            <th>Result</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in filtered" :key="v.versionId">
            <th scope="row">
              <RouterLink class="link" :to="root + v.versionId">Version {{ v.number }}</RouterLink>
              <p class="muted">
                {{
                  v.startedFromId
                    ? 'From version ' +
                      versions.find((b) => b.versionId === v.startedFromId)?.number
                    : 'Initial setup'
                }}
              </p>
            </th>
            <td>{{ categories(v).join(', ') }}</td>
            <td>
              <template v-if="v.number === 1"
                >{{ v.harness.name }} {{ v.harness.version }} · {{ v.model }}</template
              >
              <template v-else
                ><div v-for="d in changes(v, versions)" :key="d.part">
                  {{ d.name }} ·
                  <span class="muted">{{ shown(d.part, d.from, data.profiles) }}</span> →
                  {{ shown(d.part, d.to, data.profiles) }}
                </div>
                <span v-if="!changes(v, versions).length">No change</span></template
              >
            </td>
            <td>
              {{ v.note }}
              <p class="muted">
                {{ v.author ?? 'Platform' }} · {{ new Date(v.createdAt).toLocaleString() }}
              </p>
            </td>
            <td><VersionResult :version="v" /></td>
            <td>
              <StateBadge v-if="v.modelState !== 'approved'" tone="warn"
                >{{ v.model }} is {{ v.modelState }}</StateBadge
              >
              <RouterLink
                v-if="holds(session, 'config.edit', projectId)"
                class="button"
                :to="root + v.versionId + '/edit'"
                >Use as base</RouterLink
              >
            </td>
          </tr>
        </tbody></DataTable
      >
    </section>
    <section v-if="left && right" class="card stack">
      <h2>Compare versions</h2>
      <div class="page-actions">
        <label
          >Version
          <select
            :value="left.versionId"
            aria-label="Version"
            @change="$event.target instanceof HTMLSelectElement && (leftId = $event.target.value)"
          >
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select></label
        >
        <label
          >Compare with
          <select
            :value="right.versionId"
            aria-label="Compare with"
            @change="$event.target instanceof HTMLSelectElement && (rightId = $event.target.value)"
          >
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select></label
        >
      </div>
      <template v-if="left.versionId !== right.versionId">
        <VersionComparison :from="left" :to="right" :profiles="data.profiles" />
        <PlanSelection :project-id="projectId" :versions="[left, right]" /> </template
      ><span v-else>Choose two different versions.</span>
    </section>
  </template>
</template>
