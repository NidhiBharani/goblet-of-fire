<script setup lang="ts">
import type { ConfigChange, ConfigVersionAnswer } from '@goblet/api/config';
import { comparedAs, type Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { X } from '@lucide/vue';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import LockedOption from '../ui/LockedOption.vue';
import { harnessBuild } from '../ui/words';
import { memoryNames } from '../configs/coverage';
import BaselineDifference from './BaselineDifference.vue';

/** The baseline and the configs compared with it. */
const props = defineProps<{
  /** Each as its unsaved change makes it. */
  versions: ConfigVersionAnswer[];
  changes: ConfigChange[];
  comparisons: PlannedComparison[];
}>();
const plan = defineModel<Plan>('plan', { required: true });

const byId = computed(() => new Map(props.versions.map((version) => [version.versionId, version])));
const chosen = computed(
  () =>
    new Set([
      plan.value.baselineId,
      ...plan.value.compared.map(({ configVersionId }) => configVersionId),
    ]),
);
const next = computed(() => props.versions.find(({ versionId }) => !chosen.value.has(versionId)));

function nameOf({ name, number }: ConfigVersionAnswer): string {
  return `${name}, version ${String(number)}`;
}

/** Each version, except those that already have another place in the plan. */
function choicesFor(current: string | null): ConfigVersionAnswer[] {
  return props.versions.filter(
    ({ versionId }) => versionId === current || !chosen.value.has(versionId),
  );
}

function compositionOf(versionId: string | null): string {
  const version = byId.value.get(versionId ?? '');
  if (!version) return '';
  const memory = memoryNames[version.settings.memoryMode].toLowerCase();
  return `${harnessBuild(version.harness)}, ${version.model}, memory ${memory}`;
}

function comparisonOf(versionId: string): PlannedComparison | undefined {
  return props.comparisons.find(({ configVersionId }) => configVersionId === versionId);
}

function isChanged(versionId: string | null): boolean {
  return props.changes.some(({ configVersionId }) => configVersionId === versionId);
}
</script>

<template>
  <AppCard title="Configs">
    <template #aside
      ><slot />
      <LockedOption v-if="!next" reason="No more config versions available"
        ><button type="button" class="button" disabled>Add config</button></LockedOption
      ><button v-else class="button" type="button" @click="plan.compared.push(comparedAs(next))">
        Add config
      </button>
    </template>
    <DataTable fixed :min-width="560">
      <thead>
        <tr>
          <th scope="col" class="which">Config</th>
          <th scope="col">Composition</th>
          <th scope="col">Changed from baseline</th>
          <th scope="col" class="action"><span class="hidden-text">Action</span></th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">
            <div class="choice">
              <label for="baseline"><ConfigName name="Baseline" :place="0" /></label>
              <select id="baseline" v-model="plan.baselineId">
                <option :value="null">None chosen</option>
                <option
                  v-if="plan.baselineId && !byId.has(plan.baselineId)"
                  :value="plan.baselineId"
                  disabled
                >
                  Archived or deleted
                </option>
                <option
                  v-for="version in choicesFor(plan.baselineId)"
                  :key="version.versionId"
                  :value="version.versionId"
                >
                  {{ nameOf(version) }}
                </option>
              </select>
            </div>
          </th>
          <td>
            {{ compositionOf(plan.baselineId) }}
            <p v-if="isChanged(plan.baselineId)" class="muted">Unsaved change</p>
          </td>
          <td></td>
          <td></td>
        </tr>
        <tr v-for="(config, index) in plan.compared" :key="index">
          <th scope="row">
            <div class="choice">
              <ConfigName class="named" name="" :place="index + 1"
                ><input
                  v-model="config.label"
                  aria-label="Label"
                  required
                  maxlength="80"
                  autocomplete="off"
              /></ConfigName>
              <select v-model="config.configVersionId" aria-label="Config version">
                <option
                  v-if="!byId.has(config.configVersionId)"
                  :value="config.configVersionId"
                  disabled
                >
                  Archived or deleted
                </option>
                <option
                  v-for="version in choicesFor(config.configVersionId)"
                  :key="version.versionId"
                  :value="version.versionId"
                >
                  {{ nameOf(version) }}
                </option>
              </select>
            </div>
          </th>
          <td>
            {{ compositionOf(config.configVersionId) }}
            <p v-if="isChanged(config.configVersionId)" class="muted">Unsaved change</p>
          </td>
          <td>
            <template
              v-for="comparison in [comparisonOf(config.configVersionId)]"
              :key="comparison?.finding"
            >
              <BaselineDifference v-if="comparison" :comparison="comparison" />
            </template>
          </td>
          <td class="action">
            <button
              class="button"
              type="button"
              :aria-label="`Remove ${config.label}`"
              @click="plan.compared.splice(index, 1)"
            >
              <X :size="14" aria-hidden="true" />
            </button>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>

<style scoped>
.which {
  width: 40%;
}

.action {
  width: 44px;
  text-align: right;
}

.action .button {
  padding: 0 8px;
}

/* The label and the version it stands for, in line under the colour of the config. */
.choice {
  display: grid;
  gap: 4px;
}

.choice > select {
  width: calc(100% - 17px);
  margin-left: 17px;
}

.choice > .named {
  display: flex;
}

.named input {
  flex: 1;
  min-width: 0;
}
</style>
