<script setup lang="ts">
import { configSettingsSchema, settingNames, thinkingEfforts } from '@goblet/api/config';
import { gridSchema, gridAnswerSchema, type GridAnswer } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed, ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useCoverage, profileName } from '../configs/coverage';
import ModalDialog from '../ui/ModalDialog.vue';
import FormField from '../ui/FormField.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { inWords } from '../ui/words';
import type { ConfigParts } from './config-changes';

const props = defineProps<{
  parts: ConfigParts;
  projectId: string;
  experimentId: string;
  baselineId: string | null;
  refresh: () => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();
const { data: coverage } = useCoverage(props.projectId);
const { busy, run, failure } = useAction();
const baseline = ref(props.baselineId);
const harnessBuildIds = ref<string[]>([]);
const modelEntryIds = ref<string[]>([]);
watch(
  baseline,
  (id) => {
    const version = props.parts.configVersions.find((v) => v.versionId === id);
    harnessBuildIds.value = version ? [version.harnessBuildId] : [];
    modelEntryIds.value = version ? [version.modelEntryId] : [];
  },
  { immediate: true },
);
const shape = configSettingsSchema.shape;
const choices = [
  { key: 'memoryMode', values: shape.memoryMode.unwrap().options },
  { key: 'skills', values: shape.skills.unwrap().options },
  { key: 'thinkingEffort', values: [null, ...thinkingEfforts] },
] as const;
const picks = ref<{ memoryMode: string[]; skills: string[]; thinkingEffort: (string | null)[] }>({
  memoryMode: [],
  skills: [],
  thinkingEffort: [],
});
const numbers = ref({ stepBudget: '', tokenBudget: '', temperature: '', maxOutputTokens: '' });
const profiles = ref<string[]>([]);
const tools = ref<string[]>([]);
const settings = computed(() => {
  const entries: [string, unknown[]][] = Object.entries(picks.value);
  for (const [key, text] of Object.entries(numbers.value)) {
    if (text.trim())
      entries.push([
        key,
        text.split(',').map((s) => (s.trim() === 'default' ? null : Number(s.trim()))),
      ]);
  }
  entries.push([
    'profiles',
    profiles.value.map((id) =>
      id ? { mode: 'named', profileVersionId: id } : { mode: 'each_agents_own', versions: [] },
    ),
  ]);
  entries.push([
    'tools',
    tools.value.map((t) => (t === 'default' ? null : t === 'none' ? [] : t.split('+'))),
  ]);
  return Object.fromEntries(entries.filter(([, values]) => values.length));
});
const grid = computed(() => ({
  baselineId: baseline.value,
  harnessBuildIds: harnessBuildIds.value,
  modelEntryIds: modelEntryIds.value,
  settings: settings.value,
}));
const preview = ref<GridAnswer>();
watch(
  grid,
  () => {
    preview.value = undefined;
  },
  { deep: true },
);
function submit(apply: boolean) {
  return run(async () => {
    const body = gridSchema.parse(grid.value);
    const answer = await callApi(
      'POST',
      '/projects/' +
        props.projectId +
        '/experiments/' +
        props.experimentId +
        '/grid' +
        (apply ? '' : '/preview'),
      { answer: gridAnswerSchema, body, limitMs: 65000 },
    );
    if (!apply) {
      preview.value = answer;
      return;
    }
    await props.refresh();
    emit('close');
  });
}
function describe(composition: GridAnswer['leftOut'][number]['composition']) {
  const b = props.parts.harnessBuilds.find((b) => b.id === composition.harnessBuildId);
  const m = props.parts.modelEntries.find((m) => m.id === composition.modelEntryId);
  return [
    b ? b.name + ' ' + b.version : 'Missing build',
    m?.name,
    ...shapeKeys
      .filter((key) => key in settings.value)
      .map((key) => {
        const v = composition.settings[key];
        if (key === 'profiles') {
          const profile = shape.profiles.parse(v);
          return profile.mode === 'named'
            ? profileName(profile.profileVersionId, coverage.value?.profiles ?? [])
            : 'Each agent’s own';
        }
        return (
          settingNames[key] +
          ' ' +
          (v == null
            ? 'default'
            : Array.isArray(v)
              ? v.join(' + ') || 'none'
              : typeof v === 'string'
                ? v.replaceAll('_', ' ')
                : JSON.stringify(v))
        );
      }),
  ].join(' · ');
}
const shapeKeys = configSettingsSchema.keyof().options;
</script>
<template>
  <ModalDialog title="Build from grid" @close="!busy && emit('close')">
    <p>
      Blank settings keep the baseline value. Applying the grid replaces comparisons and clears
      presets.
    </p>
    <FormField label="Grid baseline" v-slot="{ field }">
      <select v-bind="field" v-model="baseline" :disabled="busy">
        <option :value="null">Choose one</option>
        <option v-for="v in parts.configVersions" :key="v.versionId" :value="v.versionId">
          {{ v.name }}, version {{ v.number }}
        </option>
      </select></FormField
    >
    <div class="columns even">
      <div class="stack">
        <b>Harness builds</b>
        <label v-for="b in parts.harnessBuilds" :key="b.id"
          ><input v-model="harnessBuildIds" type="checkbox" :value="b.id" :disabled="busy" />
          {{ b.name }} {{ b.version }}</label
        >
      </div>
      <div class="stack">
        <b>Models</b>
        <label v-for="m in parts.modelEntries.filter((m) => m.state === 'approved')" :key="m.id"
          ><input v-model="modelEntryIds" type="checkbox" :value="m.id" :disabled="busy" />
          {{ m.name }}</label
        >
      </div>
    </div>
    <div v-for="c in choices" :key="c.key" class="page-actions">
      <b>{{ settingNames[c.key] }}</b>
      <label v-for="v in c.values" :key="String(v)"
        ><input v-model="picks[c.key]" type="checkbox" :value="v" :disabled="busy" />
        {{ v === null ? 'Model default' : inWords(v) }}</label
      >
    </div>
    <p class="muted">
      Separate numbers with commas. For temperature and max output tokens, use “default” for the
      model default.
    </p>
    <div class="fields">
      <FormField
        v-for="(_, key) in numbers"
        :key="key"
        :label="settingNames[key]"
        v-slot="{ field }"
      >
        <input v-bind="field" v-model="numbers[key]" :disabled="busy"
      /></FormField>
    </div>
    <details>
      <summary>Behaviour profiles and tools</summary>
      <div class="page-actions">
        <label
          ><input v-model="profiles" type="checkbox" value="" :disabled="busy" /> Each agent’s
          own</label
        >
        <label v-for="p in coverage?.profiles" :key="p.id"
          ><input v-model="profiles" type="checkbox" :value="p.id" :disabled="busy" />
          {{ profileName(p.id, coverage?.profiles ?? []) }}</label
        >
      </div>
      <div class="page-actions">
        <b>Tool sets</b>
        <label
          v-for="t in [
            'default',
            'none',
            'files',
            'files+terminal',
            'files+terminal+web_search',
            'code_execution',
          ]"
          :key="t"
          ><input v-model="tools" type="checkbox" :value="t" :disabled="busy" />
          {{ inWords(t.replaceAll('+', ' + ')) }}</label
        >
      </div>
    </details>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <div class="page-actions">
      <button
        type="button"
        class="button"
        :disabled="busy || !baseline || !harnessBuildIds.length || !modelEntryIds.length"
        @click="submit(false)"
      >
        Preview grid
      </button>
    </div>
    <template v-if="preview">
      <b
        >{{ preview.trials }} trials including baseline · Estimated cost
        {{ preview.estimate.costUsd === null ? 'unknown' : sayUsd(preview.estimate.costUsd) }} ·
        {{ preview.estimate.tokens.toLocaleString('en') }} tokens</b
      >
      <DataTable
        ><thead>
          <tr>
            <th>Composition</th>
            <th>Plan</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(one, i) in preview.configs" :key="i">
            <td>{{ describe(one.composition) }}</td>
            <td>{{ one.configVersionId ? 'Reuse version' : 'New config' }}</td>
          </tr>
          <tr v-for="(one, i) in preview.leftOut" :key="'out' + i">
            <td>{{ describe(one.composition) }}</td>
            <td>Left out · {{ one.reason }}</td>
          </tr>
        </tbody></DataTable
      >
    </template>
    <template #actions>
      <button
        v-if="preview"
        type="button"
        class="button primary"
        :disabled="busy || !preview.configs.length"
        @click="submit(true)"
      >
        Apply grid
      </button>
      <button type="button" class="button" :disabled="busy" @click="emit('close')">Cancel</button>
    </template>
  </ModalDialog>
</template>
