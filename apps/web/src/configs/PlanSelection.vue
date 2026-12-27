<script setup lang="ts">
import { madeExperimentSchema, experimentSchema } from '@goblet/api/experiment';
import { comparedAs } from '@goblet/api/plan';
import type { ConfigSummary } from '@goblet/api/config';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string; versions: ConfigSummary[] }>();
const router = useRouter();
const session = useSession();
const name = ref('');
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
  <form
    v-if="holds(session, 'experiment.run', projectId)"
    class="page-actions"
    @submit.prevent="create"
  >
    <span v-if="versions.length < 2" class="muted"
      >Select at least two configs. The first is the baseline.</span
    >
    <template v-else>
      <span>Baseline · {{ versions[0]?.name }} v{{ versions[0]?.number }}</span>
      <input
        v-model.trim="name"
        class="input"
        required
        aria-label="Experiment name"
        placeholder="Experiment name"
        maxlength="120"
      />
      <button class="button primary" :disabled="busy || !name">Plan experiment</button></template
    >
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </form>
</template>
