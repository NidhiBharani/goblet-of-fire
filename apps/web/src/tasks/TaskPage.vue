<script setup lang="ts">
import { networkPolicyNames, taskVersionSchema } from '@goblet/api/task';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import StartTrial from '../trials/StartTrial.vue';
import { checkTypeNames } from './check-types';

const props = defineProps<{ projectId: string; versionId: string }>();
const { data: task, failure } = useAnswer(
  () => `/projects/${props.projectId}/task-versions/${props.versionId}`,
  taskVersionSchema,
);
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-if="task">
    <StartTrial :project-id="projectId" :task-version-id="versionId">
      <p class="crumb">
        <RouterLink :to="`/projects/${projectId}/tasks`">Tasks</RouterLink> / {{ task.name }}
      </p>
      <div class="page-title">
        <h1>{{ task.name }}</h1>
        <span class="muted">Version {{ task.number }}. {{ task.note }}.</span>
      </div>
    </StartTrial>
    <div class="columns">
      <div class="column">
        <section class="card stack" aria-labelledby="question">
          <h2 id="question">Question</h2>
          <p class="quoted">{{ task.question }}</p>
        </section>
        <section class="card stack" aria-labelledby="files">
          <h2 id="files">Starting files</h2>
          <p v-if="task.startingFiles.length === 0" class="muted">None</p>
          <div v-for="file in task.startingFiles" :key="file.path">
            <p class="mono file">{{ file.path }}</p>
            <pre class="quoted mono">{{ file.content }}</pre>
          </div>
        </section>
      </div>
      <div class="column">
        <section class="card stack" aria-labelledby="checks">
          <h2 id="checks">Checks</h2>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Check</th>
                  <th scope="col">Type</th>
                  <th scope="col">Expected</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="check in task.checks" :key="check.name">
                  <th scope="row">{{ check.name }}</th>
                  <td>
                    {{ checkTypeNames[check.type] }}
                    <span v-if="check.path !== null" class="mono file">{{ check.path }}</span>
                  </td>
                  <td>
                    <span v-if="check.expected === null" class="muted">File present</span>
                    <span v-else class="mono expected">{{ check.expected }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="muted">The task passes when all checks pass.</p>
        </section>
        <section class="card stack" aria-labelledby="network">
          <h2 id="network">Network policy</h2>
          <dl class="values">
            <dt>Policy</dt>
            <dd>{{ networkPolicyNames[task.networkPolicy] }}</dd>
            <template v-if="task.networkPolicy === 'limited'">
              <dt>Allowed domains</dt>
              <dd v-for="domain in task.allowedDomains" :key="domain" class="domain">
                {{ domain }}
              </dd>
            </template>
          </dl>
        </section>
      </div>
    </div>
  </template>
</template>

<style scoped>
.file {
  display: block;
  margin-bottom: 4px;
  overflow-wrap: anywhere;
}

.expected {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.domain {
  grid-column: 2;
}
</style>
