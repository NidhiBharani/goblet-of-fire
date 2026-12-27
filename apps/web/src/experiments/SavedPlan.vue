<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import CostEstimate from './CostEstimate.vue';
import ExperimentHead from './ExperimentHead.vue';

import { nameOfSetting } from '@goblet/api/plan-settings';
const inspection = ['traceDetail', 'retainedFiles', 'suggestFailureCauses'] as const;
// Reading an experiment does not grant access to the editor's models, adapters or limits.
const props = defineProps<{ projectId: string; experimentId: string; settings?: boolean }>();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments/' + props.experimentId,
  experimentSchema,
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-else-if="data">
    <ExperimentHead :project-id="projectId" :experiment="data" />
    <section v-if="settings" class="card stack">
      <h2>Settings</h2>
      <dl class="values">
        <template v-for="key in inspection" :key="key">
          <dt>{{ nameOfSetting(key) }}</dt>
          <dd>
            {{ String(data.plan.inspection[key]).replaceAll('_', ' ') }} ·
            {{ data.review.settings[key].source }}
          </dd>
        </template>
        <dt>Rubric pass mark</dt>
        <dd>
          {{
            data.plan.analysis.rubricPassMark === null
              ? 'Each task’s own'
              : data.plan.analysis.rubricPassMark + '%'
          }}
        </dd>
        <dt>Judge</dt>
        <dd>{{ data.plan.analysis.judgeModelEntryId ?? 'Platform default' }}</dd>
        <dt>Confidence level</dt>
        <dd>{{ data.plan.analysis.confidenceLevel }}%</dd>
        <dt>Time limit</dt>
        <dd>{{ data.plan.execution.timeLimitMinutes }} minutes</dd>
        <dt>Concurrent trials</dt>
        <dd>{{ data.plan.execution.concurrentTrials }}</dd>
        <dt>Processors</dt>
        <dd>{{ data.plan.execution.processors }}</dd>
        <dt>Memory</dt>
        <dd>{{ data.plan.execution.memoryGb }} GB</dd>
        <dt>Disk</dt>
        <dd>{{ data.plan.execution.diskGb }} GB</dd>
      </dl>
    </section>
    <section v-else class="card stack">
      <h2>Hypothesis</h2>
      <p>{{ data.plan.hypothesis || 'None' }}</p>
      <h2>Configs</h2>
      <RouterLink
        v-if="data.plan.baselineId"
        class="link"
        :to="{ name: 'config', params: { projectId, versionId: data.plan.baselineId } }"
        >Baseline</RouterLink
      >
      <RouterLink
        v-for="config in data.plan.compared"
        :key="config.configVersionId"
        class="link"
        :to="{ name: 'config', params: { projectId, versionId: config.configVersionId } }"
        >{{ config.label }}</RouterLink
      >
      <h2>Tasks ({{ data.plan.tasks.length }})</h2>
      <p>
        Trials per main task · {{ data.plan.trialsPerTask.main }} · Other tasks ·
        {{ data.plan.trialsPerTask.other }}
      </p>
    </section>
    <CostEstimate v-if="!settings && data.estimate" :plan="data.plan" :estimate="data.estimate" />
  </template>
</template>
