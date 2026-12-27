<script setup lang="ts">
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import { describeReviews } from '../experiments/verdict-words';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import { counted, harnessBuild } from '../ui/words';
import EvidenceLink from './EvidenceLink.vue';
import { configName, type Report } from './report';

/** What was asked and how it was tested. */
const props = defineProps<{ report: Report; labels: PlanLabels }>();
const configs = computed(() =>
  props.report.configs.toSorted(
    (a, b) => props.labels.place(a.versionId) - props.labels.place(b.versionId),
  ),
);
const results = computed(() =>
  props.report.results.state === 'worked out' ? props.report.results : undefined,
);
</script>

<template>
  <AppCard title="Hypothesis and setup">
    <p class="hypothesis">{{ report.hypothesis }}</p>
    <dl class="values">
      <dt>Compared</dt>
      <dd>
        <p v-for="c in configs" :key="c.versionId">
          <ConfigName :name="labels.name(c.versionId)" :place="labels.place(c.versionId)" />
          <span class="muted">
            · {{ configName(report, c.versionId) }}, {{ harnessBuild(c.harness) }} ×
            {{ c.model }}</span
          >
        </p>
      </dd>
      <dt>Tasks</dt>
      <dd>
        {{ counted(report.n.tasks, 'task')
        }}<template v-if="results?.taskSetNumber">
          of {{ results.taskSetName ?? 'the task set' }}, version
          {{ results.taskSetNumber }}</template
        >. {{ counted(report.n.mainTasks, 'main task') }} decide the verdict.
      </dd>
      <template v-if="results?.reviews.length">
        <dt>Task review</dt>
        <dd>{{ describeReviews(results.reviews) }}</dd>
      </template>
      <dt>Trials</dt>
      <dd>
        <EvidenceLink>{{ counted(report.n.trials, 'trial') }}</EvidenceLink> in all.
        {{ report.setup.trialsPerTask.main }} per main task<template
          v-if="report.n.mainTasks < report.n.tasks"
        >
          and {{ report.setup.trialsPerTask.other }} per other task</template
        >
        for each config.
      </dd>
      <template v-if="results">
        <dt>Scoring</dt>
        <dd>
          Score version {{ results.scoreVersion ?? 1
          }}<template v-if="results.realModel">, judged by {{ results.realModel }}</template>
          <p v-for="one in results.excluded ?? []" :key="one.taskId">
            One task is left out of every config: {{ one.reason }}
          </p>
        </dd>
      </template>
    </dl>
  </AppCard>
</template>

<style scoped>
.hypothesis {
  max-width: 90ch;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.values {
  --label-width: 84px;
}
</style>
