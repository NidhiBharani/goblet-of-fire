<script setup lang="ts">
import { settingNames, type ConfigChange } from '@goblet/api/config';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import type { Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed, ref } from 'vue';
import AppCard from '../ui/AppCard.vue';
import { configVersionName, harnessBuild } from '../ui/words';
import { useAnswer } from '../api/use-answer';
import BaselineDifference from './BaselineDifference.vue';
import ConfigGrid from './ConfigGrid.vue';
import { useMayReset } from './may-reset';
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

const mayChange = useMayReset();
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
        id: configVersionId,
        label,
        name: configVersionName(version),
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

function differs(
  comparison: PlannedComparison | undefined,
  ...parts: PlannedComparison['differences']
): boolean {
  return parts.some((part) => comparison?.differences.includes(part));
}

/** Holds a change until the plan is saved. One that leads back to the version is dropped. */
function change(now: ConfigChange, to: Partial<Omit<ConfigChange, 'configVersionId'>>): void {
  const next = { ...now, ...to };
  const others = changes.value.filter((one) => one.configVersionId !== now.configVersionId);
  changes.value = changesAnything(props.parts, next) ? [...others, next] : others;
}

/** The build of a saved version that can no longer be chosen, which still has to be read. */
function goneBuild({ harnessBuildId }: ConfigChange): string | undefined {
  if (props.parts.harnessBuilds.some(({ id }) => id === harnessBuildId)) return undefined;
  const version = props.parts.configVersions.find((v) => v.harnessBuildId === harnessBuildId);
  return version && `${harnessBuild(version.harness)} (unavailable)`;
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
  <AppCard title="Configs under test">
    <p v-if="mayChange" class="muted">
      A changed config is saved with the plan as its next version, with each agent’s own profile at
      its newest version. It needs its own runs. Earlier results stay unchanged.
    </p>
    <p v-if="columns.length === 0">No config in the plan yet. The Plan tab adds them.</p>
    <ConfigGrid v-else class="controls" :columns>
      <tr>
        <th scope="row">Harness</th>
        <td
          v-for="{ now, label, comparison } in columns"
          :key="now.configVersionId"
          :class="{ changed: differs(comparison, 'harness', 'harnessVersion') }"
        >
          <select
            :aria-label="`Harness, ${label}`"
            :value="now.harnessBuildId"
            @change="change(now, { harnessBuildId: valueOf($event) })"
          >
            <option v-if="goneBuild(now)" :value="now.harnessBuildId" disabled>
              {{ goneBuild(now) }}
            </option>
            <option v-for="build in parts.harnessBuilds" :key="build.id" :value="build.id">
              {{ harnessBuild(build) }}
            </option>
          </select>
        </td>
      </tr>
      <tr>
        <th scope="row">Model</th>
        <td
          v-for="{ now, label, models, comparison } in columns"
          :key="now.configVersionId"
          :class="{ changed: differs(comparison, 'model') }"
        >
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
              {{ entry.state === 'approved' ? entry.name : entry.name + ' (' + entry.state + ')' }}
            </option>
          </select>
          <PairSupport :pair="now" @loaded="support(now, $event)" />
        </td>
      </tr>
      <tr v-for="field in fields" :key="field">
        <th scope="row">{{ settingNames[field] }}</th>
        <td
          v-for="{ now, label, isChanged, comparison } in columns"
          :key="now.configVersionId"
          :class="{ changed: differs(comparison, field) }"
        >
          <SettingControl
            v-if="options[now.configVersionId]"
            :field="field"
            :options="options[now.configVersionId] ?? {}"
            :settings="now.settings"
            :profiles="coverage?.profiles ?? []"
            :build-id="now.harnessBuildId"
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
            :aria-label="`Reason, ${label}`"
            :value="now.reason"
            required
            maxlength="500"
            autocomplete="off"
            @input="change(now, { reason: valueOf($event) })"
          />
          <p v-else class="muted unchanged">No change</p>
        </td>
      </tr>
    </ConfigGrid>
  </AppCard>
</template>

<style scoped>
.controls {
  --name-top: 9px;
}

.outcome {
  --name-top: 4px;
}

select,
input {
  width: 100%;
}

.unchanged {
  padding-top: 5px;
}

.changed :deep(:is(select, input:not([type='checkbox']))) {
  border-color: var(--accent);
  background-color: var(--accent-bg);
  font-weight: 600;
}
</style>
