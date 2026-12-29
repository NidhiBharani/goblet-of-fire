<script setup lang="ts">
import type { Dashboard } from '@goblet/api/dashboard';
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import { harnessName, inWords } from '../ui/words';
import RunOutcomes from './RunOutcomes.vue';

type Run = Dashboard['runs'][number];
const props = defineProps<{ runs: Run[]; projectId: string }>();
const { query } = useAwaitingDiagnosis();
const route = useRoute();
const selected = ref(route.query.outcomes);
const from = ref(route.query.reference);
const to = ref(route.query.config);
const experiments = computed(() => {
  const groups = new Map<string, Run[]>();
  for (const r of props.runs) {
    if (r.state !== 'completed' || r.totalTrials === undefined) continue;
    const list = groups.get(r.experiment.id) ?? [];
    list.push(r);
    groups.set(r.experiment.id, list);
  }
  return [...groups.values()]
    .flatMap((runs) =>
      runs[0] && runs.length > 1
        ? [{ ...runs[0].experiment, endedAt: runs[0].endedAt ?? '', runs }]
        : [],
    )
    .sort((a, b) => b.endedAt.localeCompare(a.endedAt));
});
const experiment = computed(
  () => experiments.value.find((e) => e.id === selected.value) ?? experiments.value[0],
);
const candidates = computed(() => experiment.value?.runs ?? []);
const reference = computed(
  () =>
    candidates.value.find((r) => r.configVersion.versionId === from.value) ??
    candidates.value.find((r) => r.role === 'baseline') ??
    candidates.value[0],
);
const others = computed(() => candidates.value.filter((r) => r.id !== reference.value?.id));
const compared = computed(
  () => others.value.find((r) => r.configVersion.versionId === to.value) ?? others.value[0],
);
function selection(event: Event) {
  return event.target instanceof HTMLSelectElement ? event.target.value : undefined;
}
function label(r: Run) {
  const { harness, model, settings } = r.configVersion;
  return [
    String(r.number),
    harnessName(harness.name),
    settings.thinkingEffort === 'none'
      ? 'No thinking'
      : inWords(settings.thinkingEffort ?? 'model default'),
    model,
  ].join(' · ');
}
</script>

<template>
  <AppCard v-if="experiment && reference && compared" title="Observed outcomes">
    <template #aside
      >Original scoring
      <RouterLink
        class="link"
        :to="{
          name: 'runs',
          params: { projectId },
          query: { ...query, a: reference.id, b: compared.id, scoring: 'original' },
        }"
        >Compare runs</RouterLink
      >
    </template>
    <div class="selectors">
      <FormField v-slot="{ field }" label="Experiment">
        <select v-bind="field" :value="experiment.id" @change="selected = selection($event)">
          <option v-for="e in experiments" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Reference run">
        <select
          v-bind="field"
          :value="reference.configVersion.versionId"
          @change="from = selection($event)"
        >
          <option v-for="r in candidates" :key="r.id" :value="r.configVersion.versionId">
            {{ label(r) }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Compared run">
        <select
          v-bind="field"
          :value="compared.configVersion.versionId"
          @change="to = selection($event)"
        >
          <option v-for="r in others" :key="r.id" :value="r.configVersion.versionId">
            {{ label(r) }}
          </option>
        </select>
      </FormField>
    </div>
    <RunOutcomes :reference :compared />
  </AppCard>
</template>
<style scoped>
.selectors {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
@media (max-width: 960px) {
  .selectors {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
