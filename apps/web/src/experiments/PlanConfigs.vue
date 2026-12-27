<script setup lang="ts">
import { configPartNames } from '@goblet/api/config-difference';
import type { ConfigVersionAnswer } from '@goblet/api/config';
import type { Plan } from '@goblet/api/plan';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { X } from '@lucide/vue';
import { computed } from 'vue';
import StateBadge from '../StateBadge.vue';

/** The baseline and the configs compared with it. */
const props = defineProps<{ versions: ConfigVersionAnswer[]; comparisons: PlannedComparison[] }>();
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
  return `${version.harness.name} ${version.harness.version}, ${version.model}`;
}

function comparisonOf(versionId: string): PlannedComparison | undefined {
  return props.comparisons.find(({ configVersionId }) => configVersionId === versionId);
}

function namesOf({ differences }: PlannedComparison): string {
  return differences
    .map((part, index) =>
      index === 0 ? configPartNames[part] : configPartNames[part].toLowerCase(),
    )
    .join(', ');
}

function add({ versionId, name, number }: ConfigVersionAnswer): void {
  plan.value.compared.push({
    configVersionId: versionId,
    label: `${name} v${String(number)}`.slice(0, 80),
  });
}
</script>

<template>
  <section class="card stack" aria-labelledby="configs">
    <div class="head">
      <h2 id="configs">Configs</h2>
      <button class="button" type="button" :disabled="!next" @click="next && add(next)">
        Add config
      </button>
    </div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Config</th>
            <th scope="col">Composition</th>
            <th scope="col">Changed from baseline</th>
            <th scope="col" aria-label="Actions"></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">
              <label for="baseline">Baseline</label>
              <select id="baseline" v-model="plan.baselineId">
                <option :value="null">None chosen</option>
                <option
                  v-for="version in choicesFor(plan.baselineId)"
                  :key="version.versionId"
                  :value="version.versionId"
                >
                  {{ nameOf(version) }}
                </option>
              </select>
            </th>
            <td>{{ compositionOf(plan.baselineId) }}</td>
            <td></td>
            <td></td>
          </tr>
          <tr v-for="(config, index) in plan.compared" :key="index">
            <th scope="row">
              <div class="pair">
                <div>
                  <label :for="`label-${index}`">Label</label>
                  <input
                    :id="`label-${index}`"
                    v-model="config.label"
                    class="input"
                    required
                    maxlength="80"
                    autocomplete="off"
                  />
                </div>
                <div>
                  <label :for="`version-${index}`">Config version</label>
                  <select :id="`version-${index}`" v-model="config.configVersionId">
                    <option
                      v-for="version in choicesFor(config.configVersionId)"
                      :key="version.versionId"
                      :value="version.versionId"
                    >
                      {{ nameOf(version) }}
                    </option>
                  </select>
                </div>
              </div>
            </th>
            <td>{{ compositionOf(config.configVersionId) }}</td>
            <td>
              <template
                v-for="comparison in [comparisonOf(config.configVersionId)]"
                :key="comparison?.finding"
              >
                <StateBadge v-if="comparison?.finding === 'matches'" tone="warn">
                  Matches the baseline
                </StateBadge>
                <template v-else-if="comparison">
                  {{ namesOf(comparison) }}
                  <StateBadge v-if="comparison.finding === 'several differences'" tone="warn">
                    More than one difference
                  </StateBadge>
                </template>
              </template>
            </td>
            <td>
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
      </table>
    </div>
  </section>
</template>

<style scoped>
table {
  min-width: 760px;
}

tbody td {
  vertical-align: middle;
}

td:last-child {
  text-align: right;
}

label {
  display: block;
  margin-bottom: 4px;
  color: var(--muted);
  font-weight: 400;
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 14px;
}

.pair {
  display: flex;
  gap: 8px;
}

.badge {
  margin-left: 4px;
}
</style>
