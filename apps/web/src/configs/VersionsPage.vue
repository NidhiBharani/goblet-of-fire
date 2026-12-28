<script setup lang="ts">
import type { CoverageVersion } from '@goblet/api/config';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import AppCard from '../ui/AppCard.vue';
import { showDayOf, showMoment } from '../experiments/show-moment';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import PageFailure from '../ui/PageFailure.vue';
import FilterPills from '../ui/FilterPills.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateLine from '../ui/StateLine.vue';
import ValueChange from '../ui/ValueChange.vue';
import { counted, harnessBuild } from '../ui/words';
import { shown, useCoverage } from './coverage';
import LiveMark from './LiveMark.vue';
import VersionResult from './VersionResult.vue';
import PlanSelection from './PlanSelection.vue';
import VersionComparison from './VersionComparison.vue';
const props = defineProps<{ projectId: string; versionId: string }>();
const session = useSession();
const root = '/projects/' + props.projectId + '/configs/';
const { data, failure, retry } = useCoverage(props.projectId);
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
  if (v.number === 1) return ['Settings'];
  const parts = v.differences.map((d) =>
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
function selected(event: Event) {
  return event.target instanceof HTMLSelectElement ? event.target.value : '';
}
const leftId = ref('');
const rightId = ref('');
const left = computed(
  () => versions.value.find((v) => v.versionId === leftId.value) ?? versions.value[1],
);
const right = computed(
  () => versions.value.find((v) => v.versionId === rightId.value) ?? versions.value[0],
);
/** A version that another one started from is on the line itself. The others branch off it. */
const continued = computed(() => new Set(versions.value.map((v) => v.startedFromId)));
const trail = computed(() => filtered.value.length === versions.value.length);
const first = computed(() => versions.value.at(-1));
</script>

<template>
  <PageFailure v-if="failure" title="Config" :retry
    ><template #breadcrumb><RouterLink :to="root.slice(0, -1)">Configs</RouterLink></template
    >{{ failure }}</PageFailure
  >
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!current" title="Version unavailable" />
  <template v-else>
    <PageHead :title="current.name"
      ><template #breadcrumb
        ><RouterLink :to="root.slice(0, -1)">Configs</RouterLink> / {{ current.name }}</template
      ><span v-if="first" class="muted"
        >{{ counted(versions.length, 'version') }} since {{ showDayOf(first.createdAt) }}</span
      >
      <template #actions
        ><RouterLink
          v-if="holds(session, 'config.edit', projectId) && versions[0]"
          class="button primary"
          :to="root + versions[0].versionId + '/edit'"
          >New version</RouterLink
        ></template
      ></PageHead
    >
    <PageTabs label="Config"
      ><RouterLink :to="root + versionId">Settings</RouterLink
      ><RouterLink :to="root + versionId + '/versions'">Versions</RouterLink></PageTabs
    >
    <AppCard title="Version history">
      <template #aside><AwaitingDiagnosisFilter :count="data.awaitingDiagnosis" /></template>
      <div class="toolbar">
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
        <div class="field">
          <label for="author">Author</label>
          <select id="author" v-model="author">
            <option value="">Anyone</option>
            <option v-for="[id, name] in authors" :key="id" :value="id">{{ name }}</option>
          </select>
        </div>
      </div>
      <div v-if="!filtered.length" class="stack none">
        <b>No matching versions</b>
        <button
          class="link"
          type="button"
          @click="
            category = 'All';
            author = '';
          "
        >
          Clear filters
        </button>
      </div>
      <DataTable v-else class="history" :min-width="900"
        ><thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Category</th>
            <th scope="col">Change</th>
            <th scope="col">Reason</th>
            <th scope="col">Result</th>
            <th scope="col"><span class="hidden-text">Action</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in filtered" :key="v.versionId" :class="{ trail }">
            <th scope="row">
              <i
                v-if="trail"
                aria-hidden="true"
                class="node"
                :class="{
                  branch: !continued.has(v.versionId) && versions.length > 1,
                  current: v.versionId === versionId,
                }"
              ></i>
              <RouterLink class="name" :to="root + v.versionId">Version {{ v.number }}</RouterLink>
              <p class="muted">
                {{
                  v.startedFromId
                    ? 'From version ' +
                      versions.find((b) => b.versionId === v.startedFromId)?.number
                    : 'Initial setup'
                }}
              </p>
              <LiveMark
                v-if="holds(session, 'deployment.view', projectId)"
                :project-id="projectId"
                :versions="[v]"
                :beside="v.versionId"
              />
            </th>
            <td>
              <p v-for="name in categories(v)" :key="name">
                {{ v.number === 1 ? '' : name }}
              </p>
            </td>
            <td>
              <template v-if="v.number === 1"
                >{{ harnessBuild(v.harness) }}, {{ v.model }}</template
              >
              <p v-for="d in v.differences" v-else :key="d.part">
                {{ d.name }}
                <ValueChange
                  :before="shown(d.part, d.from, data.profiles)"
                  :after="shown(d.part, d.to, data.profiles)"
                />
              </p>
              <span v-if="v.number > 1 && !v.differences.length" class="muted">No change</span>
            </td>
            <td>
              {{ v.note }}
              <p class="muted" :title="showMoment(v.createdAt)">
                {{ v.author ?? 'Platform' }}, {{ showDayOf(v.createdAt) }}
              </p>
            </td>
            <td><VersionResult :version="v" /></td>
            <td class="number">
              <RouterLink
                v-if="holds(session, 'config.edit', projectId)"
                class="button"
                :to="root + v.versionId + '/edit'"
                >Use as base</RouterLink
              >
              <StateLine v-if="v.modelState !== 'approved'" class="retired" tone="warn"
                >{{ v.model }} is {{ v.modelState }}</StateLine
              >
            </td>
          </tr>
        </tbody></DataTable
      >
    </AppCard>
    <AppCard v-if="left && right" title="Compare versions">
      <div class="fields">
        <FormField v-slot="{ field }" label="Version">
          <select v-bind="field" :value="left.versionId" @change="leftId = selected($event)">
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select>
        </FormField>
        <FormField v-slot="{ field }" label="Compare with">
          <select v-bind="field" :value="right.versionId" @change="rightId = selected($event)">
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select>
        </FormField>
      </div>
      <template v-if="left.versionId !== right.versionId">
        <VersionComparison :from="left" :to="right" :profiles="data.profiles" />
        <PlanSelection :project-id="projectId" :versions="[left, right]" />
      </template>
      <p v-else class="muted">Same version selected.</p>
    </AppCard>
  </template>
</template>
<style scoped>
.fields {
  --field-width: 240px;
  max-width: 620px;
}

.none {
  gap: 2px;
  padding: 12px 0;
}

.history tbody > tr > * {
  padding-top: 9px;
  padding-bottom: 9px;
  vertical-align: top;
}

.history th {
  white-space: nowrap;
}

.retired {
  justify-content: flex-end;
  margin-top: 4px;
}

/* Where each version came from: one line through those that were continued, a branch to the others. */
.trail > th {
  position: relative;
  padding-left: 44px;
}

.trail > th::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 7px;
  width: 2px;
  background: var(--border-strong);
  content: '';
}

.trail:first-child > th::before {
  top: 17px;
}

.trail:last-child > th::before {
  bottom: auto;
  height: 17px;
}

.trail:only-child > th::before {
  display: none;
}

.node {
  position: absolute;
  z-index: 1;
  top: 12px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--neutral-solid);
}

.branch {
  left: 20px;
  border: 3px solid var(--neutral-solid);
  background: var(--surface);
}

.branch::before {
  position: absolute;
  top: 2px;
  right: 9px;
  width: 11px;
  height: 2px;
  background: var(--border-strong);
  content: '';
}

.current {
  border-color: var(--accent);
}

.current:not(.branch) {
  background: var(--accent);
}
</style>
