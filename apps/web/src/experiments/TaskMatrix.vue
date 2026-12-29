<script setup lang="ts">
import type { Matrix, MatrixCell } from '@goblet/api/matrix';
import type { TaskResults } from '@goblet/api/results';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { trialResults } from '../trials/trial-results';
import { showCount, showDuration } from '../trials/trace-figures';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted } from '../ui/words';
import EvaluatedSettings from './EvaluatedSettings.vue';
import MatrixPivot from './MatrixPivot.vue';
import SaveEvaluated from './SaveEvaluated.vue';
import type { PlanLabels } from './plan-labels';
import { dollars } from './result-figures';
import { showPercent } from './verdict-words';

const props = defineProps<{
  projectId: string;
  address: string;
  matrix: Matrix;
  tasks: TaskResults;
  labels: PlanLabels;
  leavesOut: boolean;
}>();
const session = useSession();
const route = useRoute();
const router = useRouter();
const task = computed(
  () =>
    props.tasks.find((t) => t.taskVersionId === (route.query.matrixTask ?? route.query.task)) ??
    props.tasks[0],
);
const selected = computed({
  get: () => task.value?.taskVersionId,
  set: (matrixTask) => void router.replace({ query: { ...route.query, matrixTask } }),
});
const runs = computed(
  () => new Map(task.value?.configs.map((side) => [side.configVersionId, side])),
);
function run(cell: MatrixCell) {
  return cell.configVersionId ? runs.value.get(cell.configVersionId) : undefined;
}
const figures = computed(
  () =>
    new Map(
      [...runs.value].map(([id, side]) => {
        const f = props.leavesOut ? side.leftOut : side.countedAsFailures;
        return [
          id,
          f && {
            ...f,
            id,
            name: props.labels.name(id),
            rate: f.scored ? showPercent(f.passed / f.scored) : 'No pass rate',
            latency:
              f.scored && f.durationMs !== null ? showDuration(f.durationMs / f.scored) : 'Unknown',
          },
        ];
      }),
    ),
);
const chosen = ref<MatrixCell>();
const evidence = computed(() => chosen.value && run(chosen.value));
const sharedWith = computed(
  () =>
    chosen.value?.equivalentTo &&
    props.matrix.cells.find((c) => c.key === chosen.value?.equivalentTo)?.resolved?.name,
);
function summary(cells: MatrixCell[]) {
  const ids = new Set(cells.flatMap((c) => c.configVersionId ?? []));
  const total = [...ids].reduce((count, id) => count + (runs.value.get(id)?.trials.length ?? 0), 0);
  return counted(ids.size, 'distinct run') + ' · ' + counted(total, 'trial');
}
</script>
<template>
  <AppCard v-if="task" title="Task matrix">
    <FormField v-slot="{ field }" label="Matrix task">
      <select v-bind="field" v-model="selected">
        <option v-for="t in tasks" :key="t.taskVersionId" :value="t.taskVersionId">
          {{ t.name }}
        </option>
      </select>
    </FormField>
    <p class="muted">
      Pass rate, total cost and tokens, and average latency use the final attempt of each scored
      trial. Equivalent combinations share a run.
    </p>
    <MatrixPivot :project-id :matrix selected-only>
      <template #all="{ cells }"
        ><b>{{ summary(cells) }}</b></template
      >
      <template #cell="{ cell, label }">
        <template v-for="f in [figures.get(cell.configVersionId ?? '')]" :key="f?.id">
          <template v-if="f">
            <p>
              <b>{{ f.rate }}</b><template v-if="f.scored">
                · {{ f.passed }} of {{ counted(f.scored, 'scored trial') }} passed</template
              >
            </p>
            <p v-if="f.notScored">{{ f.notScored }} not scored</p>
            <p>
              Cost {{ dollars(f.costUsd) }} · Latency {{ f.latency }} · Tokens
              {{ f.tokens === null ? 'Unknown' : showCount(f.tokens) }}
            </p>
            <p class="muted">{{ cell.equivalentTo ? 'Equivalent to ' : '' }}{{ f.name }}</p>
            <button
              class="link"
              type="button"
              :aria-label="'Trials and settings for ' + label"
              @click="chosen = cell"
            >
              Trials and settings
            </button>
          </template>
        </template>
      </template>
    </MatrixPivot>
    <ModalDialog
      v-if="chosen?.resolved && evidence"
      title="Trials and settings"
      @close="chosen = undefined"
    >
      <p>
        <b>{{ task.name }}</b> · {{ labels.name(evidence.configVersionId) }}
      </p>
      <p v-if="sharedWith" class="muted">
        Equivalent settings. This combination shares
        {{ counted(evidence.trials.length, 'trial') }} with {{ sharedWith }}.
      </p>
      <ul class="rows">
        <li v-for="trial in evidence.trials" :key="trial.id" class="split">
          <RouterLink
            class="link"
            :to="{
              name: 'trial',
              params: { projectId, trialId: trial.id },
              query: { ...route.query, task: task.taskVersionId },
              hash: '#trace',
            }"
            >Trial {{ trial.index }} and trace</RouterLink
          >
          <StateBadge :tone="trialResults[trial.result].tone">{{
            trialResults[trial.result].label
          }}</StateBadge>
          <span v-if="leavesOut && trial.result === 'failed_awaiting_diagnosis'">Left out</span>
        </li>
      </ul>
      <EvaluatedSettings
        :project-id
        :model-id="chosen.resolved.modelConfigVersionId"
        :harness-id="chosen.resolved.harnessConfigVersionId"
        :model="chosen.resolved.modelSettings"
        :harness="chosen.resolved.harnessSettings"
      />
      <SaveEvaluated
        v-if="
          evidence.countedAsFailures?.scored &&
          holds(session, 'config.edit', projectId) &&
          holds(session, 'config.view', projectId)
        "
        :project-id
        :address
        :config-version-id="evidence.configVersionId"
      />
      <template #actions="{ close }"
        ><button type="button" class="button" @click="close">Close</button></template
      >
    </ModalDialog>
  </AppCard>
</template>
