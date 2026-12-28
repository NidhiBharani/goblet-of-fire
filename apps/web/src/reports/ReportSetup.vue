<script setup lang="ts">
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import { describeReviews } from '../experiments/verdict-words';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import { holds, useSession } from '../access/session';
import DataTable from '../ui/DataTable.vue';
import { counted, madeOfVersion, configVersionName } from '../ui/words';
import EvidenceLink from './EvidenceLink.vue';
import EvaluatedSettings from '../experiments/EvaluatedSettings.vue';
import { type Report } from './report';

/** What was asked and how it was tested. */
const props = defineProps<{ report: Report; labels: PlanLabels; projectId: string }>();
const session = useSession();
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
        <div v-for="c in configs" :key="c.versionId" class="setup">
          <ConfigName :name="labels.name(c.versionId)" :place="labels.place(c.versionId)" />
          <p class="muted">{{ madeOfVersion(c) }}</p>
          <EvaluatedSettings
            v-if="c.modelConfigVersionId && c.harnessConfigVersionId && c.harnessSettings"
            :project-id
            :model-id="c.modelConfigVersionId"
            :harness-id="c.harnessConfigVersionId"
            :model="c.settings"
            :harness="c.harnessSettings"
          />
          <template v-else>{{ configVersionName(c) }}</template>
        </div>
      </dd>
      <dt>Tasks</dt>
      <dd>
        {{ counted(report.n.tasks, 'task')
        }}<template v-if="results?.taskSetNumber">
          of {{ results.taskSetName ?? 'the task set' }}, version
          {{ results.taskSetNumber }}</template
        >. {{ counted(report.n.mainTasks, 'main task') }} planned.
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
          Recorded verdict · Score version 1
          <p v-if="results.revised">
            Revised · Score version {{ results.scoreVersion ?? 1 }} · {{ results.revised.why }}
          </p>
          <p v-if="results.realModel">
            Judge for score version {{ results.scoreVersion ?? 1 }} · {{ results.realModel }}
          </p>
          <p v-for="one in results.excluded ?? []" :key="one.taskId">
            One task is left out of the revised results. {{ one.reason }}
          </p>
        </dd>
      </template>
    </dl>
    <details v-if="report.taskVersions?.length">
      <summary>Task versions</summary>
      <DataTable :min-width="280">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Trial evidence</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in report.taskVersions" :key="t.versionId">
            <th scope="row">
              <RouterLink
                v-if="holds(session, 'task.view', projectId)"
                class="link"
                :to="{ name: 'task', params: { projectId, versionId: t.versionId } }"
                >{{ configVersionName(t) }}</RouterLink
              >
              <template v-else>{{ configVersionName(t) }}</template>
            </th>
            <td>
              <EvidenceLink :filters="{ task: t.versionId }">{{
                counted(t.configs.length, 'config')
              }}</EvidenceLink>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </details>
  </AppCard>
</template>

<style scoped>
.setup + .setup {
  margin-top: 12px;
}
.hypothesis {
  max-width: 90ch;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.values {
  --label-width: 84px;
}
</style>
