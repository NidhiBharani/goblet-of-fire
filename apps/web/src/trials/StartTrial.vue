<script setup lang="ts">
import { configVersionListSchema } from '@goblet/api/config';
import { startedTrialSchema } from '@goblet/api/trial';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { configVersionName } from '../ui/words';

/** Starts a trial from a task's page. */
const props = defineProps<{ projectId: string; taskVersionId: string }>();
const session = useSession();
const router = useRouter();
const mayStart = computed(() => holds(session.value, 'experiment.run', props.projectId));

const {
  data: configs,
  failure: noConfigs,
  retry,
} = useAnswer(
  () => (mayStart.value ? `/projects/${props.projectId}/config-versions` : undefined),
  configVersionListSchema,
);
const chosen = ref<string>();
const configVersionId = computed({
  get: () => chosen.value ?? configs.value?.[0]?.versionId,
  set: (id) => (chosen.value = id),
});

const busy = ref(false);
const refusal = ref<string>();

async function start(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id } = await callApi('POST', `/projects/${props.projectId}/trials`, {
      body: { configVersionId: configVersionId.value, taskVersionId: props.taskVersionId },
      answer: startedTrialSchema,
    });
    await router.push({ name: 'trial', params: { projectId: props.projectId, trialId: id } });
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div>
    <form v-if="mayStart" class="page-actions" @submit.prevent="start">
      <label for="config" class="muted">Config</label>
      <select id="config" v-model="configVersionId">
        <option v-for="config in configs" :key="config.versionId" :value="config.versionId">
          {{ configVersionName(config) }}
        </option>
      </select>
      <button class="button primary" type="submit" :disabled="busy || !configVersionId">
        Start trial
      </button>
    </form>

    <ErrorNote v-if="refusal ?? noConfigs" :retry>{{ refusal ?? noConfigs }}</ErrorNote>
  </div>
</template>
