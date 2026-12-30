<script setup lang="ts">
import { computed, ref } from 'vue';
import MatrixOverrides from './MatrixOverrides.vue';
import { defaultsSchema } from '@goblet/api/experiment-options';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import { matrixRequestSchema } from '@goblet/api/matrix';
import type { MatrixRequest } from '@goblet/api/matrix';
import { configVersionName, harnessBuild, inWords } from '../ui/words';
import type { Library, Alternatives } from './matrix';
import CheckOption from '../ui/CheckOption.vue';
import StateLine from '../ui/StateLine.vue';

const props = defineProps<{
  library: Library;
  current: MatrixRequest | undefined;
  projectId: string;
}>();
const emit = defineEmits<{ preview: [request: MatrixRequest] }>();
const chosen = ref({
  models:
    props.current?.modelConfigVersionIds.slice() ??
    props.library.models.slice(0, 1).map((m) => m.versionId),
  harnesses:
    props.current?.harnessConfigVersionIds.slice() ??
    props.library.harnesses.slice(0, 1).map((h) => h.versionId),
});
const lists = computed(() => {
  const { models, harnesses } = props.library;
  return [
    {
      kind: 'models' as const,
      one: 'model',
      versions: models.map((version) => ({
        version,
        madeOf: version.model + ' v' + String(version.modelEntryNumber),
      })),
    },
    {
      kind: 'harnesses' as const,
      one: 'harness',
      versions: harnesses.map((version) => ({ version, madeOf: harnessBuild(version.harness) })),
    },
  ].map((list) => ({
    ...list,
    unavailable: chosen.value[list.kind].filter(
      (id) => !list.versions.some(({ version }) => version.versionId === id),
    ),
  }));
});
const {
  data: defaults,
  failure,
  retry,
} = useAnswer(() => '/projects/' + props.projectId + '/defaults', defaultsSchema);
const problem = computed(() => defaults.value?.problems.find((p) => p.field === 'baseline'));
const project = computed(() => {
  const d = defaults.value;
  const model = props.library.models.find((v) => v.versionId === d?.modelConfigVersionId);
  const harness = props.library.harnesses.find((v) => v.versionId === d?.harnessConfigVersionId);
  return model && harness && !problem.value ? { model, harness } : null;
});
const reset = ref(0);
const initial = matrixRequestSchema.shape.settings.parse(props.current?.settings);
const alternatives = (start?: MatrixRequest['settings']): Alternatives => ({
  temperature: start?.temperature ?? [],
  maxOutputTokens: start?.maxOutputTokens ?? [],
  timeoutSeconds: start?.timeoutSeconds ?? [],
  stepBudget: start?.stepBudget ?? [],
  tokenBudget: start?.tokenBudget ?? [],
  thinkingEffort: start?.thinkingEffort ?? [],
  skills: start?.skills ?? [],
  tools: start?.tools ?? [],
  instructions: start?.instructions ?? [],
  memoryMode: start?.memoryMode ?? [],
  skillVersionIds: start?.skillVersionIds ?? [],
  seedMemoryVersionId: start?.seedMemoryVersionId ?? [],
});
const settings = ref(alternatives(initial));
function resetSettings() {
  settings.value = alternatives();
  reset.value++;
}
function resetBaseline() {
  if (!project.value) return;
  chosen.value = {
    models: [project.value.model.versionId],
    harnesses: [project.value.harness.versionId],
  };
  resetSettings();
}
const raw = computed(() =>
  Object.fromEntries(Object.entries(settings.value).filter(([, values]) => values.length)),
);
const count = computed(() =>
  Object.values(raw.value).reduce(
    (n, list) => n * list.length,
    chosen.value.models.length * chosen.value.harnesses.length,
  ),
);
const request = computed(() =>
  matrixRequestSchema.safeParse({
    modelConfigVersionIds: chosen.value.models,
    harnessConfigVersionIds: chosen.value.harnesses,
    settings: raw.value,
  }),
);
function preview() {
  if (!request.value.success) return;
  const base = request.value.data;
  const saved = props.current;
  const unchanged =
    !reset.value &&
    saved &&
    saved.modelConfigVersionIds.join() === chosen.value.models.join() &&
    saved.harnessConfigVersionIds.join() === chosen.value.harnesses.join() &&
    JSON.stringify(base.settings) === JSON.stringify(saved.settings ?? {});
  emit('preview', unchanged ? saved : base);
}
</script>
<template>
  <form class="stack" @submit.prevent="preview">
    <p class="muted">Combine saved versions. Any changes here stay in this experiment.</p>
    <ErrorNote v-if="failure" what="Project defaults" :retry>{{ failure }}</ErrorNote>
    <StateLine v-else-if="problem" tone="warn"
      >Project baseline unavailable. {{ problem.reason }}</StateLine
    >
    <div v-else-if="project" class="toolbar">
      <span
        >Project baseline · {{ configVersionName(project.model) }} /
        {{ configVersionName(project.harness) }}</span
      >
      <button type="button" class="link" @click="resetBaseline">Reset baseline</button>
      <span class="muted"
        >Replaces all choices with this pair and clears variations before preview.</span
      >
    </div>
    <div class="columns even">
      <div
        v-for="{ kind, one, versions, unavailable } in lists"
        :key="kind"
        role="group"
        :aria-label="inWords(one) + ' configs'"
        class="stack"
      >
        <h3>{{ inWords(one) }} configs</h3>
        <p v-if="!versions.length">Save a {{ one }} config first.</p>
        <div class="choices">
          <template v-for="{ version, madeOf } in versions" :key="version.versionId">
            <CheckOption
              v-model="chosen[kind]"
              :name="configVersionName(version)"
              :aria-label="configVersionName(version)"
              :note="madeOf"
              :value="version.versionId"
              stacked
            />
            <StateLine v-if="version.warning" tone="warn">{{ version.warning }}</StateLine>
          </template>
          <CheckOption
            v-for="id in unavailable"
            :key="id"
            v-model="chosen[kind]"
            :value="id"
            :name="'Unavailable ' + one + ' ' + id.slice(0, 8)"
          />
        </div>
      </div>
    </div>
    <MatrixOverrides
      :key="reset"
      v-model="settings"
      :project-id
      :initial="reset ? undefined : current?.settings"
    />
    <button v-if="Object.keys(raw).length" class="link" type="button" @click="resetSettings">
      Reset to saved settings
    </button>
    <StateLine v-if="count > 1000" tone="warn"
      >Reduce to 1,000 combinations before preview.</StateLine
    >
    <p v-if="current" class="muted">
      Changing versions or settings selects all compatible cells for review and resets the baseline
      and comparison choices.
    </p>
    <div class="toolbar">
      <button class="button primary" :disabled="!request.success || count > 1000">
        Preview matrix
      </button>
      <span class="muted"
        >{{ count.toLocaleString('en') }} cells · Up to 1,000 cells, 10,000 planned comparisons and
        20,000 trials.</span
      >
    </div>
  </form>
</template>
<style scoped>
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr));
  gap: 6px;
  max-height: 230px;
  overflow: auto;
  padding: 3px;
}
</style>
