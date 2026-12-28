<script setup lang="ts">
import type { ConfigChange, ConfigVersionAnswer } from '@goblet/api/config';
import { comparedAs, nowComparing, type Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { X } from '@lucide/vue';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import LockedOption from '../ui/LockedOption.vue';
import { configVersionName } from '../ui/words';
import BaselineDifference from './BaselineDifference.vue';
import { useCoverage } from '../configs/coverage';
import { compositionOf } from './config-words';
import { useMayReset } from './may-reset';
import PlannedConfigs from './PlannedConfigs.vue';

/** The baseline and the configs compared with it. */
const props = defineProps<{
  projectId: string;
  /** Each as its unsaved change makes it. */
  versions: ConfigVersionAnswer[];
  changes: ConfigChange[];
  comparisons: PlannedComparison[];
}>();
const plan = defineModel<Plan>('plan', { required: true });

const { data: coverage } = useCoverage(props.projectId);
const mayChange = useMayReset();
const byId = computed(() => new Map(props.versions.map((version) => [version.versionId, version])));
const chosen = computed(
  () =>
    new Set([
      plan.value.baselineId,
      ...plan.value.compared.map(({ configVersionId }) => configVersionId),
    ]),
);
const next = computed(() => props.versions.find(({ versionId }) => !chosen.value.has(versionId)));

/** Each version, except those that already have another place in the plan. */
function choicesFor(current: string | null): ConfigVersionAnswer[] {
  return props.versions.filter(
    ({ versionId }) => versionId === current || !chosen.value.has(versionId),
  );
}

function comparisonOf(versionId: string): PlannedComparison | undefined {
  return props.comparisons.find(({ configVersionId }) => configVersionId === versionId);
}

function choose(index: number, { target }: Event): void {
  const one = plan.value.compared[index];
  const to = target instanceof HTMLSelectElement && byId.value.get(target.value);
  if (one && to)
    plan.value.compared[index] = nowComparing(one, byId.value.get(one.configVersionId), to);
}

function isChanged(versionId: string | null): boolean {
  return props.changes.some(({ configVersionId }) => configVersionId === versionId);
}
</script>

<template>
  <AppCard title="Configs">
    <template v-if="mayChange" #aside
      ><slot />
      <LockedOption v-if="!next" reason="No more config versions available"
        ><button type="button" class="button" disabled>Add config</button></LockedOption
      ><button v-else class="button" type="button" @click="plan.compared.push(comparedAs(next))">
        Add config
      </button>
    </template>
    <PlannedConfigs :actions="mayChange">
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
                {{ configVersionName(version) }}
              </option>
            </select>
          </div>
        </th>
        <td>
          {{ compositionOf(byId.get(plan.baselineId ?? ''), coverage?.profiles ?? []) }}
          <p v-if="isChanged(plan.baselineId)" class="muted">Unsaved change</p>
        </td>
        <td></td>
        <td v-if="mayChange"></td>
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
            <select
              :value="config.configVersionId"
              aria-label="Config version"
              @change="choose(index, $event)"
            >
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
                {{ configVersionName(version) }}
              </option>
            </select>
          </div>
        </th>
        <td>
          {{ compositionOf(byId.get(config.configVersionId), coverage?.profiles ?? []) }}
          <p v-if="isChanged(config.configVersionId)" class="muted">Unsaved change</p>
        </td>
        <td :class="{ difference: comparisonOf(config.configVersionId) }">
          <template
            v-for="comparison in [comparisonOf(config.configVersionId)]"
            :key="comparison?.finding"
          >
            <BaselineDifference v-if="comparison" :comparison="comparison" />
          </template>
        </td>
        <td v-if="mayChange" class="action">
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
    </PlannedConfigs>
  </AppCard>
</template>

<style scoped>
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
