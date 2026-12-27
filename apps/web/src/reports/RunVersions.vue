<script setup lang="ts">
import type { Detail } from './runs';
import { inWords } from '../ui/words';
import AppCard from '../ui/AppCard.vue';
import { useRoute } from 'vue-router';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
defineProps<{ run: Detail; projectId: string }>();
const route = useRoute();
const { query } = useAwaitingDiagnosis();
function open(part: string) {
  return { query: { ...route.query, part } };
}
</script>
<template>
  <AppCard title="Versions used">
    <dl class="values">
      <dt>Config</dt>
      <dd>
        <RouterLink
          class="link"
          :to="{ name: 'config', params: { projectId, versionId: run.configVersion.versionId } }"
          >{{ run.configVersion.name }} v{{ run.configVersion.number }}</RouterLink
        >
      </dd>
      <dt>Harness build</dt>
      <dd>
        <RouterLink class="link" :to="open('harness')"
          >{{ run.harnessBuild.name }} {{ run.harnessBuild.version }}</RouterLink
        >
      </dd>
      <dt>Model entry</dt>
      <dd>
        <RouterLink v-if="run.modelEntry" class="link" :to="open('model')"
          >{{ run.configVersion.model }} v{{ run.modelEntry.number }}</RouterLink
        ><span v-else>Not recorded</span>
      </dd>
      <dt>Task set</dt>
      <dd>
        <RouterLink v-if="run.taskSet" class="link" :to="open('tasks')"
          >{{ run.taskSet.name }} v{{ run.taskSet.number }}</RouterLink
        ><span v-else>Individual tasks</span>
      </dd>
      <dt>Judge</dt>
      <dd>
        <RouterLink v-if="run.judge" class="link" :to="open('judge')"
          >{{ run.judge.realModel ?? run.judge.modelEntryId }} · score version
          {{ run.scoreVersion }}</RouterLink
        ><span v-else>No judge recorded</span>
      </dd>
      <dt>Experiment</dt>
      <dd>
        <RouterLink
          class="link"
          :to="{
            name: 'experiment-report',
            params: { projectId, experimentId: run.experiment.id },
            query,
          }"
          >{{ run.experiment.name }} report</RouterLink
        >
      </dd>
    </dl>
    <div v-if="route.query.part === 'model' && run.modelEntry" class="stack">
      <h2>{{ run.configVersion.model }} v{{ run.modelEntry.number }}</h2>
      <p>{{ run.modelEntry.note }}</p>
      <p>
        Real model · {{ run.modelEntry.content.realModel ?? 'Not recorded' }} · Context window
        {{ run.modelEntry.content.contextWindow ?? 'unknown' }}
      </p>
      <p class="mono">{{ run.modelEntry.contentHash }}</p>
    </div>
    <p v-if="route.query.part === 'harness'">
      Build {{ run.harnessBuild.id }} · {{ run.harnessBuild.name }} {{ run.harnessBuild.version }} ·
      Model {{ run.configVersion.model }}
    </p>
    <p v-if="route.query.part === 'judge' && run.judge">
      Judge {{ run.judge.modelEntryId }} · Score version {{ run.judge.scoreVersionId }}
      <RouterLink
        class="link"
        :to="{
          name: 'experiment-validity',
          params: { projectId, experimentId: run.experiment.id },
          query,
        }"
        >Score versions</RouterLink
      >
    </p>
    <details :open="route.query.part === 'tasks'">
      <summary>Tasks, checks and rubrics ({{ run.taskVersions.length }})</summary>
      <div class="rows">
        <div v-for="t in run.taskVersions" :key="t.versionId">
          <RouterLink
            class="link"
            :to="{ name: 'task', params: { projectId, versionId: t.versionId } }"
            >{{ t.name }} v{{ t.number }}</RouterLink
          >
          · {{ t.main ? 'Main' : 'Other' }} · {{ t.agent.name }}
          <p v-for="c in t.checks" :key="c.name">{{ c.name }} · {{ inWords(c.type) }}</p>
          <p v-if="t.rubric.criteria.length">Rubric · pass mark {{ t.rubric.passMark }}%</p>
          <p v-for="c in t.rubric.criteria" :key="c.text">{{ c.text }} · weight {{ c.weight }}</p>
        </div>
      </div>
    </details>
  </AppCard>
</template>
