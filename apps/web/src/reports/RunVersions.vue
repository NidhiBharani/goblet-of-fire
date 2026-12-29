<script setup lang="ts">
import TableDetails from '../ui/TableDetails.vue';
import EvaluatedSettings from '../experiments/EvaluatedSettings.vue';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { checkTypeNames } from '../tasks/check-types';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import { counted, harnessBuild, inWords, configVersionName } from '../ui/words';
import type { Detail } from './runs';

/** The exact versions a run used, however many came after. */
const props = defineProps<{ run: Detail; projectId: string }>();
const version = computed(() => props.run.configVersion);
const session = useSession();
const { query } = useAwaitingDiagnosis();
const historical = computed(() => props.run.taskVersions.some((t) => t.agent));
const checkNames: Partial<Record<string, string>> = checkTypeNames;
const tasks = computed(() =>
  props.run.taskVersions.toSorted(
    (a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name),
  ),
);
</script>

<template>
  <AppCard title="Versions used">
    <dl class="values">
      <dt>Experiment</dt>
      <dd>
        <RouterLink
          class="name"
          :to="{
            name: 'experiment-results',
            params: { projectId, experimentId: run.experiment.id },
            query,
          }"
          >{{ run.experiment.name }}</RouterLink
        >
      </dd>
      <dt>Config</dt>
      <dd>
        <EvaluatedSettings
          v-if="
            version.modelConfigVersionId &&
            version.harnessConfigVersionId &&
            version.harnessSettings
          "
          :project-id
          :model-id="version.modelConfigVersionId"
          :harness-id="version.harnessConfigVersionId"
          :model="version.settings"
          :harness="version.harnessSettings"
        />
        <template v-else>{{ configVersionName(version) }}</template>
      </dd>
      <dt>Harness build</dt>
      <dd>{{ harnessBuild(run.harnessBuild) }}</dd>
      <dt>Model entry</dt>
      <dd v-if="run.modelEntry">
        <RouterLink
          v-if="holds(session, 'model.view', projectId)"
          class="name"
          :to="'/models/' + run.modelEntry.modelEntryId"
          >{{ run.configVersion.model }} v{{ run.modelEntry.number }}</RouterLink
        ><template v-else>{{ run.configVersion.model }} v{{ run.modelEntry.number }}</template>
        <p class="muted">
          Real model {{ run.modelEntry.content.realModel ?? 'not recorded' }}, context window
          {{ run.modelEntry.content.contextWindow?.toLocaleString('en') ?? 'unknown'
          }}<template v-if="run.modelEntry.content.contextWindow"> tokens</template>
        </p>
      </dd>
      <dd v-else class="muted">Not recorded</dd>
      <dt>Task set</dt>
      <dd>
        {{
          run.taskSet ? `${run.taskSet.name}, version ${run.taskSet.number}` : 'Individual tasks'
        }}
      </dd>
      <dt>Judge</dt>
      <dd>
        <span v-if="run.oracle">External Oracle via MCP</span>
        <template v-else-if="run.judge">{{ run.judge.realModel ?? 'Model not reported' }}</template>
        <span v-else class="muted">No judge recorded</span>
      </dd>
      <dt>Scoring</dt>
      <dd>
        <RouterLink
          class="name"
          :to="{
            name: 'experiment-validity',
            params: { projectId, experimentId: run.experiment.id },
            query,
          }"
          >Score version {{ run.scoreVersion }}</RouterLink
        >
      </dd>
    </dl>
    <details>
      <summary>Tasks, checks and rubrics ({{ run.taskVersions.length }})</summary>
      <DataTable :min-width="720">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Part</th>
            <th v-if="historical" scope="col">Agent</th>
            <th scope="col">Checks</th>
            <th scope="col">Rubric</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in tasks" :key="t.versionId">
            <th scope="row">
              <RouterLink
                class="name"
                :to="{ name: 'task', params: { projectId, versionId: t.versionId } }"
                >{{ t.name }} v{{ t.number }}</RouterLink
              >
            </th>
            <td>{{ t.main ? 'Main' : 'Other' }}</td>
            <td v-if="historical">{{ t.agent?.name ?? 'None' }}</td>
            <td>
              <TableDetails :fold="t.checks.length > 2" :summary="counted(t.checks.length, 'check')"
                ><p v-for="c in t.checks" :key="c.name">
                  {{ c.name }}
                  <span class="muted">{{ checkNames[c.type] ?? inWords(c.type) }}</span>
                </p></TableDetails
              >
              <span v-if="!t.checks.length" class="muted">None</span>
            </td>
            <td>
              <details v-if="t.rubric.criteria.length">
                <summary>
                  {{ t.rubric.criteria.length }}
                  {{ t.rubric.criteria.length === 1 ? 'criterion' : 'criteria' }}, pass mark
                  {{ t.rubric.passMark }}%
                </summary>
                <p v-for="c in t.rubric.criteria" :key="c.text">
                  {{ c.text }} <span class="muted">weight {{ c.weight }}</span>
                </p>
              </details>
              <span v-else class="muted">None</span>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </details>
  </AppCard>
</template>

<style scoped>
summary + * {
  margin-top: 10px;
}
</style>
