<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { nameOfSetting, sayValue, type SettingName } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import { inWords } from '../ui/words';

/** Every setting of an experiment with where it comes from, to read. In the order of the form. */
const props = defineProps<{ experiment: ExperimentAnswer }>();

const columns: { title: string; settings: SettingName[] }[][] = [
  [
    {
      title: 'Trials and tasks',
      settings: ['tasksUsed', 'trialsPerMainTask', 'trialsPerOtherTask'],
    },
    {
      title: 'Analysis',
      settings: ['confidenceLevel', 'minimumDifference', 'maximumUnscored', 'groupBy'],
    },
  ],
  [
    {
      title: 'Execution',
      settings: [
        'concurrentTrials',
        'platformFaultRetries',
        'timeLimitMinutes',
        'processors',
        'memoryGb',
        'diskGb',
        'spendingCap',
        'addresses',
      ],
    },
    { title: 'Inspection', settings: ['traceDetail', 'retainedFiles', 'suggestFailureCauses'] },
  ],
];

function describe(setting: SettingName) {
  const { settings, overrides } = props.experiment.review;
  const said = sayValue(settings, setting);
  const override = overrides.find((one) => one.setting === setting);
  return {
    name: nameOfSetting(setting),
    // The others are figures, names or addresses, which stand as they are.
    value: setting === 'traceDetail' || setting === 'retainedFiles' ? inWords(said) : said,
    source: inWords(settings[setting].source) + (override ? `. Default: ${override.default}` : ''),
  };
}

const rubricPassMark = computed(() => {
  const mark = props.experiment.plan.analysis.rubricPassMark;
  return mark === null ? 'Each task’s own' : `${String(mark)}%`;
});
/** Without a choice of its own, a locked plan keeps the judge that was the default then. */
const judge = computed(() => {
  if (!props.experiment.plan.analysis.judgeModelEntryId) return 'Platform default';
  return props.experiment.lock ? 'Fixed when the plan was locked' : 'Chosen for this experiment';
});
</script>

<template>
  <div class="columns even">
    <div v-for="(groups, index) in columns" :key="index" class="column">
      <AppCard v-for="{ title, settings } in groups" :key="title" :title>
        <dl class="values">
          <template v-if="title === 'Analysis'">
            <dt>Rubric pass mark</dt>
            <dd>{{ rubricPassMark }}</dd>
            <dt>Judge</dt>
            <dd>{{ judge }}</dd>
          </template>
          <template v-for="{ name, value, source } in settings.map(describe)" :key="name">
            <dt>{{ name }}</dt>
            <dd>
              {{ value }}
              <p class="muted">{{ source }}</p>
            </dd>
          </template>
        </dl>
      </AppCard>
    </div>
  </div>
</template>

<style scoped>
.values {
  --label-width: 170px;
}
</style>
