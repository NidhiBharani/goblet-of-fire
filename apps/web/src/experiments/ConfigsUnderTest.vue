<script setup lang="ts">
import DataTable from '../ui/DataTable.vue';
import { settingNames, type ConfigChange } from '@goblet/api/config';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import type { Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed, ref } from 'vue';
import { useAnswer } from '../api/use-answer';
import BaselineDifference from './BaselineDifference.vue';
import { changesAnything, type ConfigParts } from './config-changes';
import type { Options } from '@goblet/api/allowed-options';
import PairSupport from '../configs/PairSupport.vue';
import SettingControl from '../configs/SettingControl.vue';
import { compatible, fields } from '../configs/options';
import { useCoverage } from '../configs/coverage';

/** The configs of a plan side by side, to change without leaving it. */
const props = defineProps<{
  projectId: string;
  plan: Plan;
  parts: ConfigParts;
  comparisons: PlannedComparison[];
}>();
const changes = defineModel<ConfigChange[]>('changes', { required: true });

const { data: limits } = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const mostTokens = computed(() => limits.value?.limits.tokensPerTrial);

/** One for each config in the plan, the baseline first. */
const columns = computed(() => {
  const { baselineId, compared } = props.plan;
  const planned = [
    ...(baselineId === null ? [] : [{ configVersionId: baselineId, label: 'Baseline' }]),
    ...compared,
  ];
  return planned.flatMap(({ configVersionId, label }) => {
    const version = props.parts.configVersions.find(
      ({ versionId }) => versionId === configVersionId,
    );
    if (!version) return [];
    const change = changes.value.find((one) => one.configVersionId === configVersionId);
    const { harnessBuildId, modelEntryId, settings } = version;
    return [
      {
        label,
        name: `${version.name}, version ${String(version.number)}`,
        models: props.parts.modelEntries.filter(
          (entry) =>
            entry.state === 'approved' || entry.id === (change?.modelEntryId ?? modelEntryId),
        ),
        isBaseline: configVersionId === baselineId,
        isChanged: change !== undefined,
        comparison: props.comparisons.find((one) => one.configVersionId === configVersionId),
        /** All the config holds now, whether or not it is changed. */
        now: change ?? { configVersionId, harnessBuildId, modelEntryId, settings, reason: '' },
      },
    ];
  });
});

/** Holds a change until the plan is saved. One that leads back to the version is dropped. */
function change(now: ConfigChange, to: Partial<Omit<ConfigChange, 'configVersionId'>>): void {
  const next = { ...now, ...to };
  const others = changes.value.filter((one) => one.configVersionId !== now.configVersionId);
  changes.value = changesAnything(props.parts, next) ? [...others, next] : others;
}

const { data: coverage } = useCoverage(props.projectId);
const options = ref<Record<string, Options | undefined>>({});
function support(now: ConfigChange, allowed: Options | undefined) {
  options.value[now.configVersionId] = allowed;
  const original = props.parts.configVersions.find((v) => v.versionId === now.configVersionId);
  if (
    allowed &&
    original &&
    (original.harnessBuildId !== now.harnessBuildId || original.modelEntryId !== now.modelEntryId)
  ) {
    const settings = compatible(allowed, now.settings);
    if (JSON.stringify(settings) !== JSON.stringify(now.settings)) change(now, { settings });
  }
}

function valueOf({ target }: Event): string {
  return target instanceof HTMLSelectElement || target instanceof HTMLInputElement
    ? target.value
    : '';
}
</script>

<template>
  <section class="card stack" aria-labelledby="configs-under-test">
    <div>
      <h2 id="configs-under-test">Configs under test</h2>
      <p class="muted">
        A changed config is saved with the plan as its next version. It needs its own runs. Earlier
        results stay unchanged.
      </p>
    </div>
    <p v-if="columns.length === 0">No config in the plan yet. The Plan tab adds them.</p>
    <DataTable v-else fixed :min-width="150 + 180 * columns.length">
      <thead>
        <tr>
          <td></td>
          <th v-for="{ now, label, name } in columns" :key="now.configVersionId" scope="col">
            <b>{{ label }}</b>
            <br />
            {{ name }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Harness</th>
          <td v-for="{ now, label } in columns" :key="now.configVersionId">
            <select
              :aria-label="`Harness, ${label}`"
              :value="now.harnessBuildId"
              @change="change(now, { harnessBuildId: valueOf($event) })"
            >
              <option v-for="build in parts.harnessBuilds" :key="build.id" :value="build.id">
                {{ build.name }} {{ build.version }}
              </option>
            </select>
          </td>
        </tr>
        <tr>
          <th scope="row">Model</th>
          <td v-for="{ now, label, models } in columns" :key="now.configVersionId">
            <select
              :aria-label="`Model, ${label}`"
              :value="now.modelEntryId"
              @change="change(now, { modelEntryId: valueOf($event) })"
            >
              <option
                v-for="entry in models"
                :key="entry.id"
                :value="entry.id"
                :disabled="entry.state !== 'approved'"
              >
                {{
                  entry.state === 'approved' ? entry.name : entry.name + ' (' + entry.state + ')'
                }}
              </option>
            </select>
            <PairSupport :pair="now" @loaded="support(now, $event)" />
          </td>
        </tr>
        <tr v-for="field in fields" :key="field">
          <th scope="row">{{ settingNames[field] }}</th>
          <td v-for="{ now, label, isChanged } in columns" :key="now.configVersionId">
            <SettingControl
              v-if="options[now.configVersionId]"
              :field="field"
              :options="options[now.configVersionId] ?? {}"
              :settings="now.settings"
              :profiles="coverage?.profiles ?? []"
              :column="label"
              :limit="isChanged ? mostTokens : undefined"
              @change="change(now, { settings: $event })"
            />
          </td>
        </tr>
        <tr class="outcome">
          <th scope="row">Changed from baseline</th>
          <td v-for="{ now, isBaseline, comparison } in columns" :key="now.configVersionId">
            <span v-if="isBaseline" class="muted">Baseline</span>
            <BaselineDifference v-else-if="comparison" :comparison="comparison" />
          </td>
        </tr>
        <tr v-if="columns.some(({ isChanged }) => isChanged)">
          <th scope="row">Reason</th>
          <td v-for="{ now, label, isChanged } in columns" :key="now.configVersionId">
            <input
              v-if="isChanged"
              class="input"
              :aria-label="`Reason, ${label}`"
              :value="now.reason"
              required
              maxlength="500"
              autocomplete="off"
              @input="change(now, { reason: valueOf($event) })"
            />
            <span v-else class="muted">No change</span>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </section>
</template>

<style scoped>
thead td {
  width: 150px;
  border-bottom: 1px solid var(--border);
}

thead b {
  color: var(--text);
  font-weight: 600;
}

thead th {
  padding: 0 6px 6px;
}

tbody td {
  padding: 4px 6px;
}

tbody tr + tr {
  border-top: 0;
}

tbody .outcome > * {
  padding-top: 9px;
  border-top: 1px solid var(--border);
  vertical-align: top;
}

select,
.input {
  width: 100%;
}

.limit {
  display: block;
  font-weight: 400;
}
</style>
