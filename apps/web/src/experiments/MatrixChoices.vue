<script setup lang="ts">
import { computed, ref } from 'vue';
import MatrixOverrides from './MatrixOverrides.vue';
import { matrixRequestSchema } from '@goblet/api/matrix';
import type { MatrixRequest } from '@goblet/api/matrix';
import { configVersionName, harnessBuild } from '../ui/words';
import type { Library, Alternatives } from './matrix';
import CheckOption from '../ui/CheckOption.vue';
import StateLine from '../ui/StateLine.vue';

const props = defineProps<{
  library: Library;
  current: MatrixRequest | undefined;
  projectId: string;
}>();
const emit = defineEmits<{ preview: [request: MatrixRequest] }>();
const models = ref(
  props.current?.modelConfigVersionIds.slice() ??
    props.library.models.slice(0, 1).map((m) => m.versionId),
);
const harnesses = ref(
  props.current?.harnessConfigVersionIds.slice() ??
    props.library.harnesses.slice(0, 1).map((h) => h.versionId),
);
const unavailable = (ids: string[], versions: { versionId: string }[]) =>
  ids.filter((id) => !versions.some((v) => v.versionId === id));
const initial = matrixRequestSchema.shape.settings.parse(props.current?.settings);
const settings = ref<Alternatives>({
  temperature: initial?.temperature ?? [],
  maxOutputTokens: initial?.maxOutputTokens ?? [],
  stepBudget: initial?.stepBudget ?? [],
  tokenBudget: initial?.tokenBudget ?? [],
  thinkingEffort: initial?.thinkingEffort ?? [],
  skills: initial?.skills ?? [],
  tools: initial?.tools ?? [],
  instructions: initial?.instructions ?? [],
  memoryMode: initial?.memoryMode ?? [],
  skillVersionIds: initial?.skillVersionIds ?? [],
  seedMemoryVersionId: initial?.seedMemoryVersionId ?? [],
});
const raw = computed(() =>
  Object.fromEntries(Object.entries(settings.value).filter(([, values]) => values.length)),
);
const count = computed(() =>
  Object.values(raw.value).reduce(
    (n, list) => n * list.length,
    models.value.length * harnesses.value.length,
  ),
);
const request = computed(() =>
  matrixRequestSchema.safeParse({
    modelConfigVersionIds: models.value,
    harnessConfigVersionIds: harnesses.value,
    settings: raw.value,
  }),
);
function preview() {
  if (!request.value.success) return;
  const base = request.value.data;
  const saved = props.current;
  const unchanged =
    saved &&
    saved.modelConfigVersionIds.join() === models.value.join() &&
    saved.harnessConfigVersionIds.join() === harnesses.value.join() &&
    JSON.stringify(base.settings) === JSON.stringify(saved.settings ?? {});
  emit('preview', unchanged ? saved : base);
}
</script>
<template>
  <form class="stack" @submit.prevent="preview">
    <p class="muted">Combine saved versions. Any changes here stay in this experiment.</p>
    <div class="columns even">
      <div role="group" aria-label="Model configs" class="stack">
        <h3>Model configs</h3>
        <p v-if="!library.models.length">Save a model config first.</p>
        <div class="choices">
          <template v-for="model in library.models" :key="model.versionId">
            <CheckOption
              v-model="models"
              :name="configVersionName(model)"
              :aria-label="configVersionName(model)"
              :note="model.model + ' v' + String(model.modelEntryNumber)"
              :value="model.versionId"
              stacked
            />
            <StateLine v-if="model.warning" tone="warn">{{ model.warning }}</StateLine>
          </template>
          <CheckOption
            v-for="id in unavailable(models, library.models)"
            :key="id"
            v-model="models"
            :value="id"
            :name="'Unavailable model ' + id.slice(0, 8)"
          />
        </div>
      </div>
      <div role="group" aria-label="Harness configs" class="stack">
        <h3>Harness configs</h3>
        <p v-if="!library.harnesses.length">Save a harness config first.</p>
        <div class="choices">
          <template v-for="harness in library.harnesses" :key="harness.versionId">
            <CheckOption
              v-model="harnesses"
              :name="configVersionName(harness)"
              :aria-label="configVersionName(harness)"
              :note="harnessBuild(harness.harness)"
              :value="harness.versionId"
              stacked
            />
            <StateLine v-if="harness.warning" tone="warn">{{ harness.warning }}</StateLine>
          </template>
          <CheckOption
            v-for="id in unavailable(harnesses, library.harnesses)"
            :key="id"
            v-model="harnesses"
            :value="id"
            :name="'Unavailable harness ' + id.slice(0, 8)"
          />
        </div>
      </div>
    </div>
    <MatrixOverrides v-model="settings" :project-id :initial="current?.settings" />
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
