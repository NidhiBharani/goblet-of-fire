<script setup lang="ts">
import { configSettingsSchema, settingNames, thinkingEfforts } from '@goblet/api/config';
import { gridSchema, gridAnswerSchema, type GridAnswer } from '@goblet/api/experiment-options';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed, ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { profileName, shown, useCoverage } from '../configs/coverage';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { configVersionName, counted, harnessBuild } from '../ui/words';
import type { ConfigParts } from './config-changes';
import { sayTokens } from './estimate-words';
import GridChoices from './GridChoices.vue';

/** Every combination of the chosen parts as a compared config, shown before the plan takes them. */
const props = defineProps<{
  parts: ConfigParts;
  projectId: string;
  experimentId: string;
  baselineId: string | null;
  refresh: () => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();
const { data: coverage } = useCoverage(props.projectId);
const profiles = computed(() => coverage.value?.profiles ?? []);
const { busy, run, failure } = useAction();

const models = computed(() => props.parts.modelEntries.filter((m) => m.state === 'approved'));
const baseline = ref(props.baselineId);
const base = computed(() => props.parts.configVersions.find((v) => v.versionId === baseline.value));

/** What is ticked in each group. An empty text is the default of the setting. */
type PickKey =
  | 'harnessBuildIds'
  | 'modelEntryIds'
  | 'memoryMode'
  | 'skills'
  | 'thinkingEffort'
  | 'profiles'
  | 'tools';
const picks = ref<Record<PickKey, string[]>>({
  harnessBuildIds: [],
  modelEntryIds: [],
  memoryMode: [],
  skills: [],
  thinkingEffort: [],
  profiles: [],
  tools: [],
});
interface Group {
  key: PickKey;
  name: string;
  options: { value: string; name: string }[];
}
watch(
  base,
  (version) => {
    // A build or a model that can no longer be used is not offered, so it is not ticked either.
    picks.value.harnessBuildIds = props.parts.harnessBuilds
      .map(({ id }) => id)
      .filter((id) => id === version?.harnessBuildId);
    picks.value.modelEntryIds = models.value
      .map(({ id }) => id)
      .filter((id) => id === version?.modelEntryId);
  },
  { immediate: true },
);

const toolSets = [
  'files',
  'files+terminal',
  'files+terminal+web_search',
  'code_execution',
] as const;
const shape = configSettingsSchema.shape;
const words = (key: keyof typeof shape, values: string[]) =>
  values.map((value) => ({ value, name: shown(key, value, []) }));
const combined = computed((): Group[] => [
  {
    key: 'harnessBuildIds',
    name: 'Harness builds',
    options: props.parts.harnessBuilds.map((b) => ({ value: b.id, name: harnessBuild(b) })),
  },
  {
    key: 'modelEntryIds',
    name: 'Models',
    options: models.value.map((m) => ({ value: m.id, name: m.name })),
  },
]);
const settingGroups = computed((): Group[] => [
  {
    key: 'memoryMode',
    name: settingNames.memoryMode,
    options: words('memoryMode', shape.memoryMode.unwrap().options),
  },
  {
    key: 'thinkingEffort',
    name: settingNames.thinkingEffort,
    options: [{ value: '', name: 'Model default' }, ...words('thinkingEffort', thinkingEfforts)],
  },
  {
    key: 'skills',
    name: settingNames.skills,
    options: words('skills', shape.skills.unwrap().options),
  },
]);
const moreGroups = computed((): Group[] => [
  {
    key: 'profiles',
    name: settingNames.profiles,
    options: [
      { value: '', name: 'Each agent’s own' },
      ...profiles.value.map((p) => ({ value: p.id, name: profileName(p.id, profiles.value) })),
    ],
  },
  {
    key: 'tools',
    name: settingNames.tools,
    options: [
      { value: '', name: 'Harness defaults without web' },
      { value: 'none', name: 'None' },
      ...toolSets.map((set) => ({ value: set, name: shown('tools', toolsOf(set), []) })),
    ],
  },
]);
function toolsOf(set: string) {
  return shape.tools.parse(set === '' ? null : set === 'none' ? [] : set.split('+'));
}

const typed = ref({ stepBudget: '', tokenBudget: '', temperature: '', maxOutputTokens: '' });
type NumberKey = keyof typeof typed.value;
const numberKeys: NumberKey[] = ['stepBudget', 'tokenBudget', 'temperature', 'maxOutputTokens'];
/** The numbers of each field, or what is wrong with the first that cannot be used. */
const numbers = computed(() =>
  numberKeys.map((key) => {
    const values: (number | null)[] = [];
    let error: string | undefined;
    for (const text of typed.value[key].split(',').map((one) => one.trim())) {
      if (!text) continue;
      const value = text.toLowerCase() === 'default' ? null : Number(text);
      const read = shape[key].safeParse(value);
      if (Number.isNaN(value)) error ??= `“${text}” is not a number.`;
      else if (!read.success)
        error ??=
          value === null
            ? 'It has no model default.'
            : `${text}: ${read.error.issues[0]?.message ?? 'Not allowed'}.`;
      else values.push(value);
    }
    return { key, values, error };
  }),
);
/** What the field keeps when it is left empty. */
function kept(key: NumberKey): string {
  return base.value ? shown(key, base.value.settings[key], []) : '';
}

const settings = computed(() => {
  const { memoryMode, skills, thinkingEffort, profiles: ids, tools } = picks.value;
  const entries: [string, unknown[]][] = [
    ['memoryMode', memoryMode],
    ['skills', skills],
    ['thinkingEffort', thinkingEffort.map((effort) => effort || null)],
    ...numbers.value.map(({ key, values }): [string, unknown[]] => [key, values]),
    [
      'profiles',
      ids.map((id) =>
        id ? { mode: 'named', profileVersionId: id } : { mode: 'each_agents_own', versions: [] },
      ),
    ],
    ['tools', tools.map(toolsOf)],
  ];
  return Object.fromEntries(entries.filter(([, values]) => values.length));
});
const grid = computed(() => ({
  baselineId: baseline.value,
  harnessBuildIds: picks.value.harnessBuildIds,
  modelEntryIds: picks.value.modelEntryIds,
  settings: settings.value,
}));
const complete = computed(
  () =>
    baseline.value !== null &&
    picks.value.harnessBuildIds.length > 0 &&
    picks.value.modelEntryIds.length > 0 &&
    numbers.value.every(({ error }) => !error),
);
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
    const path = `/projects/${props.projectId}/experiments/${props.experimentId}/grid`;
    const answer = await callApi('POST', apply ? path : path + '/preview', {
      answer: gridAnswerSchema,
      body,
      limitMs: 65000,
    });
    if (!apply) {
      preview.value = answer;
      return;
    }
    await props.refresh();
    emit('close');
  });
}

type Composition = GridAnswer['leftOut'][number]['composition'];
function madeOf({ harnessBuildId, modelEntryId }: Composition): string {
  const build = props.parts.harnessBuilds.find((b) => b.id === harnessBuildId);
  const model = props.parts.modelEntries.find((m) => m.id === modelEntryId);
  return `${build ? harnessBuild(build) : 'Missing build'}, ${model?.name ?? 'missing model'}`;
}
/** The settings the grid varies, with their value in this config. */
function varied({ settings: own }: Composition): string {
  const values = configSettingsSchema.partial().safeParse(own).data;
  return configSettingsSchema
    .keyof()
    .options.filter((key) => key in settings.value)
    .map((key) => `${settingNames[key]}: ${shown(key, values?.[key] ?? null, profiles.value)}`)
    .join(' · ');
}
</script>
<template>
  <ModalDialog title="Build from grid" @close="!busy && emit('close')">
    <p class="muted">
      Every combination becomes a config compared with the baseline. They replace the compared
      configs of the plan.
    </p>
    <FormField v-slot="{ field }" label="Grid baseline">
      <select v-bind="field" v-model="baseline" :disabled="busy">
        <option :value="null">Choose one</option>
        <option v-for="v in parts.configVersions" :key="v.versionId" :value="v.versionId">
          {{ configVersionName(v) }}
        </option>
      </select></FormField
    >
    <GridChoices
      v-for="g in combined"
      :key="g.key"
      v-model="picks[g.key]"
      :name="g.name"
      :options="g.options"
      :disabled="busy"
    />
    <h3>Settings to vary</h3>
    <p class="muted">A setting left empty keeps the value of the baseline.</p>
    <GridChoices
      v-for="g in settingGroups"
      :key="g.key"
      v-model="picks[g.key]"
      :name="g.name"
      :options="g.options"
      :disabled="busy"
    />
    <div class="fields">
      <FormField
        v-for="{ key, error } in numbers"
        :key="key"
        v-slot="{ field }"
        :label="settingNames[key]"
        :error="error"
      >
        <input
          v-bind="field"
          v-model="typed[key]"
          :placeholder="kept(key)"
          autocomplete="off"
          :disabled="busy"
      /></FormField>
    </div>
    <p class="muted">
      Separate several numbers with commas. “default” is the model default of temperature and max
      output tokens.
    </p>
    <details>
      <summary>Behaviour profiles and tools</summary>
      <div class="stack">
        <GridChoices
          v-for="g in moreGroups"
          :key="g.key"
          v-model="picks[g.key]"
          :name="g.name"
          :options="g.options"
          :disabled="busy"
        />
      </div>
    </details>
    <section v-if="preview" class="stack preview" aria-label="Preview" role="status">
      <p>
        <b>{{ counted(preview.trials, 'trial') }} including baseline</b>
        <span class="muted">
          · Estimated cost
          {{ preview.estimate.costUsd === null ? 'unknown' : sayUsd(preview.estimate.costUsd) }},
          {{ sayTokens(preview.estimate.tokens) }}</span
        >
      </p>
      <DataTable v-if="preview.configs.length" :max-rows="6" style="--lines: 2">
        <thead>
          <tr>
            <th scope="col">Compared config</th>
            <th scope="col">Version</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(one, i) in preview.configs" :key="i">
            <td>
              {{ madeOf(one.composition) }}
              <p class="muted">{{ varied(one.composition) }}</p>
            </td>
            <td>{{ one.configVersionId ? 'Saved before' : 'New' }}</td>
          </tr>
        </tbody>
      </DataTable>
      <p v-else>No combination can be used.</p>
      <DataTable v-if="preview.leftOut.length" :max-rows="6" style="--lines: 2">
        <thead>
          <tr>
            <th scope="col">Left out</th>
            <th scope="col">Reason</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(one, i) in preview.leftOut" :key="i">
            <td>
              {{ madeOf(one.composition) }}
              <p class="muted">{{ varied(one.composition) }}</p>
            </td>
            <td>{{ one.reason }}</td>
          </tr>
        </tbody>
      </DataTable>
    </section>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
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
      <button
        v-else
        type="button"
        class="button primary"
        :disabled="busy || !complete"
        @click="submit(false)"
      >
        Preview grid
      </button>
      <button type="button" class="button" :disabled="busy" @click="emit('close')">Cancel</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.fields {
  --field-width: 130px;
}

details > .stack {
  margin-top: 8px;
}

.preview {
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
</style>
