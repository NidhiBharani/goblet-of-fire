<script setup lang="ts">
import { computed, ref } from 'vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import { experimentStateNames } from '@goblet/api/experiment';
import { showMoment } from '../experiments/show-moment';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { measuresInOrder, splits, type Run } from './runs';
const props = defineProps<{
  runs: Run[];
  projectId: string;
  selectable: boolean;
  scoring: string;
  unplanned: boolean;
}>();
const { query } = useAwaitingDiagnosis();
const selected = ref<string[]>([]);
const groups = computed(() => splits(props.runs));
const split = ref(0);
const measure = computed(() => measuresInOrder[split.value]);
</script>
<template>
  <AppCard title="Run figures" flush>
    <template #aside>
      <template v-if="selectable"
        ><RouterLink
          v-if="selected.length === 2"
          class="button primary"
          :to="{ query: { ...$route.query, a: selected[0], b: selected[1] } }"
          >Compare runs</RouterLink
        ><span v-else>Select two runs to compare</span></template
      >
    </template>
    <DataTable :min-width="180 + runs.length * 190" fixed>
      <thead>
        <tr>
          <th scope="col">Experiment</th>
          <th v-for="r in runs" :key="r.id" scope="col">
            <RouterLink
              class="name"
              :to="{
                name: 'experiment-results',
                params: { projectId, experimentId: r.experiment.id },
                query,
              }"
              >{{ r.experiment.name }}</RouterLink
            >
            <p class="muted">
              {{ r.endedAt ? showMoment(r.endedAt) : experimentStateNames[r.state] }}
            </p>
            <div class="toolbar">
              <input
                v-if="selectable"
                type="checkbox"
                :aria-label="'Select run ' + r.number"
                :value="r.id"
                v-model="selected"
                :disabled="selected.length >= 2 && !selected.includes(r.id)"
              />
              <RouterLink
                class="link"
                :to="{
                  name: 'run',
                  params: { projectId, runId: r.id },
                  query: { ...query, scoring },
                }"
                >Run {{ r.number }}</RouterLink
              >
            </div>
            <RouterLink
              class="name"
              :to="{ name: 'config', params: { projectId, versionId: r.configVersion.versionId } }"
              >{{ r.configVersion.name }} v{{ r.configVersion.number }}</RouterLink
            >
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="m in measuresInOrder" :key="m.key">
          <tr>
            <th scope="row">{{ m.label }}</th>
            <td v-for="r in runs" :key="r.id" class="number">
              <template v-if="r[m.key]"
                ><ShareBar v-if="m.key === 'passRate'" :share="r[m.key].value" thin />
                <strong>{{ m.format(r[m.key].value) }}</strong>
                <p class="muted">
                  {{ m.format(r[m.key].interval.low) }} to
                  {{
                    r[m.key].interval.high === null
                      ? 'no upper limit'
                      : m.format(r[m.key].interval.high)
                  }}
                </p></template
              >
              <span v-else class="muted">Unavailable</span>
            </td>
          </tr>
          <tr v-if="m.key === 'passRate'">
            <th scope="row">Verdict</th>
            <td v-for="r in runs" :key="r.id">
              <VerdictBadge v-if="unplanned" verdict="no_verdict" /><VerdictBadge
                v-else-if="r.verdict"
                :verdict="r.verdict"
              /><span v-else>{{ r.role === 'baseline' ? 'Baseline' : 'Pending' }}</span>
              <p v-if="!unplanned && r.revised">
                Revised <VerdictBadge :verdict="r.revised.verdict" />
              </p>
            </td>
          </tr>
        </template>
        <tr>
          <th :colspan="runs.length + 1">
            <label
              >Breakdown
              <select class="input" v-model="split">
                <option v-for="(m, i) in measuresInOrder" :key="m.key" :value="i">
                  {{ m.label }}
                </option>
              </select></label
            >
          </th>
        </tr>
        <template v-for="g in groups" :key="g.title">
          <tr>
            <th>{{ g.title }}</th>
            <th v-for="r in runs" :key="r.id" class="number">Run {{ r.number }}</th>
          </tr>
          <tr v-for="item in g.rows" :key="item.id">
            <th scope="row">{{ item.name }}</th>
            <td v-for="(value, i) in item.values" :key="i" class="number">
              <template v-if="measure && value?.[measure.key]"
                >{{ measure.format(value[measure.key].value) }}
                <p class="muted">
                  {{ measure.format(value[measure.key].interval.low) }} to
                  {{
                    value[measure.key].interval.high === null
                      ? 'no upper limit'
                      : measure.format(value[measure.key].interval.high)
                  }}
                </p></template
              ><span v-else>—</span>
            </td>
          </tr>
        </template>
      </tbody></DataTable
    >
  </AppCard>
</template>
