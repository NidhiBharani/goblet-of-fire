<script setup lang="ts">
import {
  capabilityEstimateSchema,
  capabilityTestSchema,
  capabilityTestsSchema,
  modelVersionSchema,
} from '@goblet/api/models';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed, ref, watch } from 'vue';
import { useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import { inWords } from '../ui/words';
import { showMoment } from '../experiments/show-moment';
import { values } from './setting';

const props = defineProps<{ path: string; versionId: string; dirty: boolean }>();
const emit = defineEmits<{ approved: [] }>();
const projectId = defineModel<string | undefined>({ required: true });
const session = useSession();
const path = () => props.path + '/capability-tests';
const { data: estimate, failure: noEstimate } = useAnswer(
  () => path() + '/estimate',
  capabilityEstimateSchema,
);
const { data: tests, failure: noTests, readAgain } = useAnswer(path, capabilityTestsSchema);
const { run, busy, failure } = useAction();
const selected = ref('');
const test = computed(() => tests.value?.find((t) => t.id === selected.value) ?? tests.value?.[0]);
const settings = ref<string[]>([]);
watch(test, () => {
  settings.value = [];
});
const corrections = computed(() => [
  ...new Set(test.value?.results.filter((r) => r.correction).map((r) => r.setting)),
]);
function chooseTest(event: Event) {
  if (event.target instanceof HTMLSelectElement) selected.value = event.target.value;
}
function probe() {
  return run(async () => {
    const result = await callApi('POST', path(), {
      answer: capabilityTestSchema,
      body: { projectId: projectId.value },
      limitMs: 270000,
    });
    selected.value = result.id;
    await readAgain();
  });
}
function approve() {
  const current = test.value;
  if (!current || current.versionId !== props.versionId) return;
  return run(async () => {
    await callApi('POST', '/capability-tests/' + current.id + '/approve', {
      answer: modelVersionSchema,
      body: { settings: settings.value },
    });
    settings.value = [];
    emit('approved');
  });
}
</script>
<template>
  <AppCard title="Capability test">
    <template #aside>
      <label
        >Project charged for the test
        <select v-model="projectId" :disabled="busy">
          <option v-for="p in session?.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </label>
      <button v-if="estimate" class="button" :disabled="busy || !projectId" @click="probe">
        Run {{ estimate.calls }} test calls ({{
          estimate.costUsd === null ? 'cost unknown' : sayUsd(estimate.costUsd)
        }})
      </button>
    </template>
    <p class="muted">
      Tests use the saved version. Only approved corrections create a new version.
    </p>
    <ErrorNote v-if="failure || noEstimate || noTests">{{
      failure || noEstimate || noTests
    }}</ErrorNote>
    <template v-if="test">
      <div class="page-actions">
        <label
          >Test results
          <select :value="test.id" :disabled="busy" @change="chooseTest">
            <option v-for="item in tests" :key="item.id" :value="item.id">
              {{ showMoment(item.testedAt) }} ·
              {{ item.versionId === versionId ? 'Current version' : 'Earlier version' }}
            </option>
          </select></label
        >
      </div>
      <DataTable
        ><thead>
          <tr>
            <th>Setting</th>
            <th>Value</th>
            <th>Test result</th>
            <th>Observation</th>
            <th>Correction</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in test.results" :key="row.setting + String(row.value)">
            <th scope="row">{{ inWords(row.setting) }}</th>
            <td>{{ row.value }}</td>
            <td>
              <StateBadge v-if="row.outcome === 'differs'" tone="warn">Differs</StateBadge
              ><StateBadge v-else-if="row.outcome === 'untested'" tone="neutral"
                >Untested</StateBadge
              ><StateBadge v-else tone="good">Confirmed</StateBadge>
            </td>
            <td>{{ row.observed }}</td>
            <td>
              {{
                row.correction
                  ? row.correction.support === 'no'
                    ? 'Not supported'
                    : row.correction.type === 'boolean'
                      ? 'Supported'
                      : values(row.correction, row.setting)
                  : '—'
              }}
            </td>
          </tr>
        </tbody></DataTable
      >
      <div v-if="test.versionId === versionId && corrections.length" class="page-actions">
        <label v-for="setting in corrections" :key="setting"
          ><input v-model="settings" type="checkbox" :value="setting" :disabled="busy" />
          {{ inWords(setting) }}</label
        >
        <button class="button" :disabled="busy || !settings.length || dirty" @click="approve">
          Approve corrections
        </button>
        <span v-if="dirty" class="muted">Save edits before approving corrections.</span>
      </div>
    </template>
  </AppCard>
</template>
