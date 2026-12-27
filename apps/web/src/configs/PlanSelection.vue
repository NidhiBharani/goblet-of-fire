<script setup lang="ts">
import { madeExperimentSchema, experimentSchema } from '@goblet/api/experiment';
import { comparedAs } from '@goblet/api/plan';
import type { ConfigSummary } from '@goblet/api/config';
import { ref, useId } from 'vue';
import { useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string; versions: ConfigSummary[] }>();
const router = useRouter();
const session = useSession();
const name = ref('');
const id = useId();
const { run, failure, busy } = useAction();
function create() {
  const [first, ...rest] = props.versions;
  if (!first || !rest.length) return;
  return run(async () => {
    const root = '/projects/' + props.projectId + '/experiments';
    const { id } = await callApi('POST', root, {
      body: { name: name.value },
      answer: madeExperimentSchema,
    });
    const path = root + '/' + id;
    const { plan } = await callApi('GET', path, { answer: experimentSchema });
    await callApi('PUT', path, {
      answer: experimentSchema,
      body: {
        name: name.value,
        plan: { ...plan, baselineId: first.versionId, compared: rest.map(comparedAs) },
      },
    });
    await router.push(path);
  });
}
</script>
<template>
  <form v-if="holds(session, 'experiment.run', projectId)" class="stack" @submit.prevent="create">
    <p v-if="versions.length < 2" class="muted">
      Select at least two configs to plan an experiment. The first is the baseline.
    </p>
    <div v-else class="toolbar">
      <span
        ><b>{{ versions.length }} configs.</b> Baseline: {{ versions[0]?.name }} v{{
          versions[0]?.number
        }}</span
      >
      <div class="field">
        <label :for="id">Experiment name</label>
        <input :id="id" v-model.trim="name" required maxlength="120" autocomplete="off" />
      </div>
      <button class="button primary" :disabled="busy || !name">Plan experiment</button>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </form>
</template>
