<script setup lang="ts">
import {
  capabilityTestsSchema,
  modelVersionSchema,
  type CapabilityResult,
} from '@goblet/api/models';
import { computed, ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import CheckField from '../ui/CheckField.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { inWords } from '../ui/words';
import { values } from './setting';
import TestOutcome from './TestOutcome.vue';

/** What each test call found, and the corrections a person can approve. Absent until there is a test. */
const props = defineProps<{ path: string; versionId: string; dirty: boolean }>();
const emit = defineEmits<{
  approved: [];
  /** What the newest test of the current version found. */
  tested: [results: CapabilityResult[] | undefined];
}>();
const { data: tests, failure: noTests, retry } = useAnswer(() => props.path, capabilityTestsSchema);
const { run, busy, failure } = useAction();

const chosen = ref<string>();
const test = computed(() => tests.value?.find((t) => t.id === chosen.value) ?? tests.value?.[0]);
const ofCurrent = computed(() => tests.value?.find((t) => t.versionId === props.versionId));
watch(
  ofCurrent,
  (current) => {
    // A new test is shown by itself.
    chosen.value = undefined;
    emit('tested', current?.results);
  },
  { immediate: true },
);

const approved = ref<string[]>([]);
watch(test, () => {
  approved.value = [];
});
/** One for each setting to correct. Several calls can lead to the same correction. */
const corrections = computed(() => {
  if (test.value?.versionId !== props.versionId) return [];
  const bySetting = new Map<string, string>();
  for (const { setting, correction } of test.value.results) {
    if (correction)
      bySetting.set(
        setting,
        correction.support === 'no'
          ? 'Not supported'
          : correction.type === 'boolean'
            ? 'Supported'
            : values(correction, setting),
      );
  }
  return [...bySetting].map(([setting, value]) => ({ setting, value }));
});
function showValue(value: CapabilityResult['value']): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'number' ? value.toLocaleString('en') : inWords(value);
}
function approve() {
  const current = test.value;
  if (!current) return;
  return run(async () => {
    await callApi('POST', '/capability-tests/' + current.id + '/approve', {
      answer: modelVersionSchema,
      body: { settings: approved.value },
    });
    emit('approved');
  });
}
</script>

<template>
  <ErrorNote v-if="noTests" :retry>{{ noTests }}</ErrorNote>
  <AppCard v-if="test && tests" title="Capability test">
    <template #aside>
      <span v-if="tests.length === 1">{{ showMoment(test.testedAt) }}</span>
      <select v-else v-model="chosen" aria-label="Test shown" :disabled="busy">
        <option v-for="(item, i) in tests" :key="item.id" :value="i === 0 ? undefined : item.id">
          {{ showMoment(item.testedAt) }}, {{ item.versionId === versionId ? 'this' : 'earlier' }}
          version
        </option>
      </select>
    </template>
    <p v-if="test.versionId !== versionId" class="muted">
      This test was of an earlier version. Run it again to check the current one.
    </p>
    <DataTable :min-width="520">
      <thead>
        <tr>
          <th scope="col">Setting</th>
          <th scope="col">Value</th>
          <th scope="col">Test result</th>
          <th scope="col">Observed</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in test.results" :key="row.setting + String(row.value)">
          <th scope="row">{{ inWords(row.setting) }}</th>
          <td>{{ showValue(row.value) }}</td>
          <td><TestOutcome :outcome="row.outcome" /></td>
          <td>{{ row.observed }}</td>
        </tr>
      </tbody>
    </DataTable>
    <template v-if="corrections.length">
      <h3>Proposed corrections</h3>
      <CheckField
        v-for="{ setting, value } in corrections"
        :key="setting"
        v-model="approved"
        :label="inWords(setting)"
        :hint="value"
        :value="setting"
        :disabled="busy"
      />
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button
          type="button"
          class="button"
          :disabled="busy || !approved.length || dirty"
          @click="approve"
        >
          Approve corrections
        </button>
        <span class="muted">{{
          dirty ? 'Save your edits first.' : 'They are saved as a new version.'
        }}</span>
      </div>
    </template>
  </AppCard>
</template>
