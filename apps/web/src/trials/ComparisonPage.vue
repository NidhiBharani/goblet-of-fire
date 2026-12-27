<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { trialComparisonSchema } from '@goblet/api/insight';
import { parseTraceEvent } from '@goblet/contracts';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import PageHead from '../ui/PageHead.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import CodeBlock from '../ui/CodeBlock.vue';
import TraceRow from './TraceRow.vue';
import { trialResults } from './trial-results';
import FileChanges from './FileChanges.vue';
import ChangeTrials from './ChangeTrials.vue';

const props = defineProps<{ projectId: string }>();
const route = useRoute();
const root = computed(() => '/projects/' + props.projectId);
const sides = ['left', 'right'] as const;
const { data: pair, failure } = useAnswer(() => {
  const params = new URLSearchParams();
  for (const key of sides) {
    const value = route.query[key];
    if (typeof value === 'string') params.set(key, value);
  }
  return root.value + '/trial-comparison?' + params.toString();
}, trialComparisonSchema);
const first = computed(() => pair.value?.firstDifference);
const columns = computed(() => {
  const p = pair.value;
  return p
    ? sides.map((side) => {
        const trial = p[side];
        return {
          side,
          trial,
          result: trial.result ? trialResults[trial.result] : null,
          answer: trial.attempts.at(-1)?.output?.finalAnswer,
        };
      })
    : [];
});
</script>
<template>
  <PageHead title="Trial comparison">
    <template #breadcrumb
      ><RouterLink :to="root + '/experiments'">Experiments</RouterLink>
      <template v-if="pair?.left.run">
        /
        <RouterLink
          :to="{
            name: 'experiment-results',
            params: { projectId, experimentId: pair.left.run.experiment.id },
            query: { task: pair.left.task.versionId },
          }"
          >{{ pair.left.run.experiment.name }}</RouterLink
        ></template
      ></template
    >
    <template v-if="pair"
      >{{ pair.left.task.name }} ·
      {{
        first
          ? 'First difference at session ' + first.session + ', step ' + first.step
          : 'No difference in recorded steps'
      }}</template
    >
  </PageHead>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!pair" />
  <AppCard v-else flush>
    <DataTable fixed :min-width="680">
      <thead>
        <tr>
          <th v-for="{ trial, result, side } in columns" :key="side" scope="col">
            <div class="stack">
              <div class="toolbar">
                <RouterLink
                  class="link"
                  :to="{ name: 'trial', params: { projectId, trialId: trial.id } }"
                  >{{ trial.config.name }} · Trial {{ trial.index }}</RouterLink
                >
                <StateBadge v-if="result" :tone="result.tone">{{ result.label }}</StateBadge>
              </div>
              <ChangeTrials
                v-if="trial.run"
                :address="root + '/experiments/' + trial.run.experiment.id"
                :config="trial.config.versionId"
                :task="trial.task.versionId"
                :side
              />
            </div>
          </th>
        </tr>
      </thead>
      <tbody v-for="step in pair.steps" :key="step.session + '/' + step.step">
        <tr>
          <th colspan="2" scope="rowgroup">
            Session {{ step.session }}, step {{ step.step }}
            <StateBadge
              v-if="first?.session === step.session && first.step === step.step"
              tone="warn"
              >First difference</StateBadge
            >
            <span v-else-if="!step.same" class="muted"> · Different</span>
          </th>
        </tr>
        <tr>
          <td v-for="side in sides" :key="side">
            <ol v-if="step[side].length">
              <TraceRow
                v-for="(event, index) in step[side]"
                :key="index"
                :event="parseTraceEvent(event)"
                offset=""
              />
            </ol>
            <span v-else class="muted">No events</span>
          </td>
        </tr>
      </tbody>
      <tbody>
        <tr>
          <th colspan="2" scope="rowgroup">Output</th>
        </tr>
        <tr>
          <td v-for="{ side, answer } in columns" :key="side">
            <CodeBlock v-if="answer != null" :text="answer" wrap /><span v-else class="muted"
              >No final answer</span
            >
          </td>
        </tr>
        <tr>
          <td v-for="side in sides" :key="side"><FileChanges :changes="pair.files[side]" /></td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
</template>
<style scoped>
ol {
  margin: 0;
  padding: 0;
}
td {
  vertical-align: top;
  overflow-wrap: anywhere;
  white-space: normal;
}
</style>
