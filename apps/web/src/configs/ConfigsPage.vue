<script setup lang="ts">
import { settingNames, type CoverageVersion } from '@goblet/api/config';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import CopyToProject from '../project-settings/CopyToProject.vue';
import AppCard from '../ui/AppCard.vue';
import CheckOption from '../ui/CheckOption.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { harnessBuild, inWords } from '../ui/words';
import { shown, useCoverage } from './coverage';
import LiveMark from './LiveMark.vue';
import MatrixGap from './MatrixGap.vue';
import PlanSelection from './PlanSelection.vue';
import VersionResult from './VersionResult.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId + '/configs';
const session = useSession();
const { data, failure, retry } = useCoverage(props.projectId);
const selected = ref<string[]>([]);
const all = ref(false);
/** The settings by which the matrix can be read, and the values that always have a column. */
const dimensions = {
  memoryMode: ['on', 'on_from_seed', 'shared', 'off'],
  thinkingEffort: [],
  skills: ['own_and_profile', 'profile_only', 'off'],
  stepBudget: [],
} as const;
type Dimension = keyof typeof dimensions;
const dimension = ref<Dimension>('memoryMode');
const versions = computed(() => data.value?.versions ?? []);
const latest = computed(() =>
  versions.value.filter((v, i, rows) => rows.findIndex((r) => r.configId === v.configId) === i),
);
const rows = computed(() => (all.value ? versions.value : latest.value));
const chosen = computed(() =>
  selected.value.flatMap((id) => versions.value.filter((v) => v.versionId === id)),
);
const picked = ref('');
const copy = computed({
  get: () => picked.value || (latest.value[0]?.configId ?? ''),
  set: (id) => (picked.value = id),
});
/** There is another project that this person may copy a config to. */
const mayCopy = computed(() =>
  session.value?.projects.some(
    ({ id }) => id !== props.projectId && holds(session.value, 'config.edit', id),
  ),
);
const valueOf = (version: CoverageVersion) => version.settings[dimension.value];
const columns = computed(() => {
  const field = dimension.value;
  const used = versions.value.map(valueOf);
  const sorted = [...new Set([...dimensions[field], ...used])].sort((one, other) =>
    field === 'stepBudget' ? Number(one) - Number(other) : 0,
  );
  return sorted.map((value) => ({
    value,
    name: `${settingNames[field]}: ${shown(field, value, []).toLowerCase()}`,
  }));
});
/** One row for each harness build with each model, those of one harness together. */
const pairs = computed(() =>
  Array.from(
    Map.groupBy(versions.value, (v) => v.harnessBuildId + '/' + v.modelEntryId),
    ([id, [first, ...others]]) => (first ? { id, first, versions: [first, ...others] } : []),
  )
    .flat()
    .sort((one, other) => nameOf(one.first).localeCompare(nameOf(other.first), 'en')),
);
const nameOf = (version: CoverageVersion) => harnessBuild(version.harness) + ' ' + version.model;
</script>
<template>
  <PageHead title="Configs"
    ><span class="muted">A config combines one harness, one model and its settings</span>
    <template #actions
      ><RouterLink
        v-if="holds(session, 'config.edit', projectId)"
        class="button primary"
        :to="root + '/new'"
        >New config</RouterLink
      ></template
    ></PageHead
  >
  <ErrorNote v-if="failure" what="Configs" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!versions.length" title="No configs yet"
    >A config is what an experiment compares: a harness, a model and their settings.</EmptyState
  >
  <template v-else>
    <AppCard title="Coverage matrix">
      <template #aside>
        <div class="toolbar">
          <div class="field">
            <label for="dimension">Setting</label>
            <select id="dimension" v-model="dimension">
              <option v-for="(_, field) in dimensions" :key="field" :value="field">
                {{ settingNames[field] }}
              </option>
            </select>
          </div>
        </div>
      </template>
      <DataTable :min-width="860" fixed
        ><thead>
          <tr>
            <th scope="col" class="harness">Harness</th>
            <th scope="col" class="model">Model</th>
            <th v-for="{ value, name } in columns" :key="value ?? ''" scope="col">{{ name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="pair in pairs" :key="pair.id">
            <th scope="row">{{ harnessBuild(pair.first.harness) }}</th>
            <td>{{ pair.first.model }}</td>
            <td v-for="{ value } in columns" :key="value ?? ''">
              <div class="cell">
                <CheckOption
                  v-for="v in pair.versions.filter((one) => valueOf(one) === value)"
                  :key="v.versionId"
                  v-model="selected"
                  stacked
                  :value="v.versionId"
                  :name="v.name + ' v' + v.number"
                  :note="v.tested === null ? 'Unavailable' : v.tested ? 'Tested' : 'Untested'"
                  :aria-label="'Select ' + v.name + ' v' + v.number"
                />
              </div>
              <template v-if="!pair.versions.some((one) => valueOf(one) === value)">
                <MatrixGap
                  v-if="holds(session, 'adapter.view', projectId)"
                  :pair="pair.first"
                  :field="dimension"
                  :value="String(value ?? '')"
                />
                <span v-else class="muted">No config</span></template
              >
            </td>
          </tr>
        </tbody></DataTable
      >
      <PlanSelection :project-id="projectId" :versions="chosen" />
    </AppCard>
    <AppCard title="Saved configs">
      <template #aside>
        <AwaitingDiagnosisFilter :count="data.awaitingDiagnosis" />
        <button class="link" type="button" @click="all = !all">
          {{ all ? 'View latest versions' : 'View all versions' }}
        </button>
      </template>
      <DataTable :min-width="820"
        ><thead>
          <tr>
            <th scope="col">Config</th>
            <th scope="col">Harness</th>
            <th scope="col">Model</th>
            <th scope="col">Changed settings</th>
            <th scope="col">Verdict</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in rows" :key="v.versionId">
            <th scope="row">
              <RouterLink class="name" :to="root + '/' + v.versionId">{{ v.name }}</RouterLink>
              <p class="muted">Version {{ v.number }}</p>
              <LiveMark
                v-if="holds(session, 'deployment.view', projectId)"
                :project-id="projectId"
                :versions="all ? [v] : versions.filter((one) => one.configId === v.configId)"
                :beside="v.versionId"
              />
            </th>
            <td>{{ harnessBuild(v.harness) }}</td>
            <td>
              {{ v.model }}
              <p v-if="v.modelState !== 'approved'" class="muted">{{ inWords(v.modelState) }}</p>
            </td>
            <td>
              <p v-for="d in v.differences" :key="d.part">
                {{ d.name }}: {{ shown(d.part, d.to, data.profiles) }}
              </p>
              <span v-if="!v.differences.length" class="muted">None</span>
            </td>
            <td><VersionResult :version="v" /></td>
          </tr></tbody
      ></DataTable>
      <div v-if="mayCopy" class="toolbar">
        <div class="field">
          <label for="copy">Config to copy</label>
          <select id="copy" v-model="copy">
            <option v-for="v in latest" :key="v.configId" :value="v.configId">{{ v.name }}</option>
          </select>
        </div>
        <CopyToProject :id="copy" :key="copy" :project-id="projectId" kind="configs" />
      </div>
    </AppCard>
  </template>
</template>
<style scoped>
.harness {
  width: 15%;
}
.model {
  width: 13%;
}
.cell {
  display: grid;
  gap: 4px;
}
.cell:empty {
  display: none;
}
td,
th {
  overflow-wrap: anywhere;
}
</style>
