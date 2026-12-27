<script setup lang="ts">
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import CopyToProject from '../project-settings/CopyToProject.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { changes, shown, useCoverage } from './coverage';
import PlanSelection from './PlanSelection.vue';
import VersionResult from './VersionResult.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId + '/configs';
const session = useSession();
const { data, failure } = useCoverage(props.projectId);
const selected = ref<string[]>([]);
const all = ref(false);
const modes = ['on', 'on_from_seed', 'shared', 'off'];
const versions = computed(() => data.value?.versions ?? []);
const latest = computed(() =>
  versions.value.filter((v, i, rows) => rows.findIndex((r) => r.configId === v.configId) === i),
);
const rows = computed(() => (all.value ? versions.value : latest.value));
const chosen = computed(() =>
  selected.value.flatMap((id) => versions.value.filter((v) => v.versionId === id)),
);
const copy = ref('');
const pairs = computed(() => {
  const groups = Map.groupBy(versions.value, (v) => v.harnessBuildId + '/' + v.modelEntryId);
  return Array.from(groups, ([id, list]) => ({
    id,
    first: list[0],
    cells: modes.map((mode) => list.filter((v) => v.settings.memoryMode === mode)),
  }));
});
</script>
<template>
  <PageHead title="Configs"
    ><span class="muted">A config combines one harness, one model and its settings.</span>
    <template #actions
      ><RouterLink
        v-if="holds(session, 'config.edit', projectId)"
        class="button primary"
        :to="root + '/new'"
        >New config</RouterLink
      ></template
    ></PageHead
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!versions.length" title="No configs yet" />
  <template v-else>
    <section class="card stack">
      <h2>Coverage matrix</h2>
      <DataTable :min-width="720"
        ><thead>
          <tr>
            <th>Harness</th>
            <th>Model</th>
            <th v-for="mode in modes" :key="mode">Memory {{ mode.replaceAll('_', ' ') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="pair in pairs" :key="pair.id">
            <th scope="row">{{ pair.first?.harness.name }}, {{ pair.first?.harness.version }}</th>
            <td>{{ pair.first?.model }}</td>
            <td v-for="(cell, i) in pair.cells" :key="i">
              <span v-if="!cell.length" class="muted">No config</span>
              <label
                v-for="v in cell"
                :key="v.versionId"
                class="cell"
                :class="{ tested: v.tested }"
              >
                <input
                  v-model="selected"
                  type="checkbox"
                  :value="v.versionId"
                  :aria-label="'Select ' + v.name + ' v' + v.number"
                />{{ v.name }} v{{ v.number }} ·
                {{ v.tested === null ? 'Unavailable' : v.tested ? 'Tested' : 'Untested' }}</label
              >
            </td>
          </tr>
        </tbody></DataTable
      >
      <PlanSelection :project-id="projectId" :versions="chosen" />
    </section>
    <section class="card stack">
      <div class="page-head">
        <h2>Evaluated configs</h2>
        <AwaitingDiagnosisFilter :count="data.awaitingDiagnosis" /><button
          class="button"
          @click="all = !all"
        >
          {{ all ? 'Latest versions' : 'View all versions' }}
        </button>
      </div>
      <DataTable :min-width="760"
        ><thead>
          <tr>
            <th>Config</th>
            <th>Harness</th>
            <th>Model</th>
            <th>Changed settings</th>
            <th>Verdict</th>
            <th>History</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="v in rows" :key="v.versionId">
            <th scope="row">
              <RouterLink class="link" :to="root + '/' + v.versionId">{{ v.name }}</RouterLink> v{{
                v.number
              }}
            </th>
            <td>{{ v.harness.name }}, {{ v.harness.version }}</td>
            <td>{{ v.model }} {{ v.modelState === 'approved' ? '' : v.modelState }}</td>
            <td>
              {{
                changes(v, versions)
                  .map((d) => d.name + ' → ' + shown(d.part, d.to, data?.profiles ?? []))
                  .join(', ') || 'None'
              }}
            </td>
            <td><VersionResult :version="v" /></td>
            <td>
              <RouterLink class="link" :to="root + '/' + v.versionId + '/versions'"
                >Versions</RouterLink
              >
            </td>
          </tr>
        </tbody></DataTable
      >
      <div v-if="session && session.projects.length > 1" class="page-actions">
        <select v-model="copy" aria-label="Config to copy">
          <option value="">First config</option>
          <option v-for="v in latest" :key="v.configId" :value="v.configId">{{ v.name }}</option>
        </select>
        <CopyToProject
          v-if="latest[0]"
          :key="copy"
          :project-id="projectId"
          kind="configs"
          :id="copy || latest[0].configId"
        />
      </div></section
  ></template>
</template>
<style scoped>
.cell {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--quiet);
  border-radius: 4px;
  padding: 5px 8px;
  margin: 2px 0;
  cursor: pointer;
}
.tested {
  background: var(--accent-bg);
}
.cell:has(:checked) {
  outline: 1px solid var(--accent);
}
</style>
