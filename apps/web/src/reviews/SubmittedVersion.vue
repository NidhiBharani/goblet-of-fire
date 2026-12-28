<script setup lang="ts">
import { watch } from 'vue';
import { useRouter } from 'vue-router';
import { validationSchema } from '@goblet/api/task';
import { summarySchema } from '@goblet/api/reviews';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ base: string; versionId: string; reviewerId: string | null }>();
const router = useRouter();
const version = props.base + '/task-versions/' + props.versionId;
const {
  data,
  failure: readError,
  retry,
} = useAnswer(
  () => version + '/validation',
  validationSchema.nullable(),
  (v) => (v?.state === 'waiting' || v?.state === 'running' ? 1500 : false),
);
const { run, failure } = useAction();
watch(
  () => data.value?.state,
  (state) => {
    if (state !== 'passed') return;
    void run(async () => {
      const next = await callApi('POST', version + '/reviews', {
        answer: summarySchema,
        body: { reviewerId: props.reviewerId },
      });
      await router.push(props.base + '/reviews/' + next.id);
    });
  },
  { immediate: true },
);
</script>
<template>
  <AppCard title="Version saved">
    <ErrorNote v-if="readError || failure" :retry>{{ readError || failure }}</ErrorNote>
    <ErrorNote v-else-if="data?.state === 'failed'"
      >Validation failed. Open the saved version to see what needs fixing.</ErrorNote
    >
    <p v-else role="status">
      {{
        data?.state === 'passed'
          ? 'Sending for review…'
          : 'Validating before review. Keep this page open to send automatically.'
      }}
    </p>
    <RouterLink class="link" :to="base + '/tasks/' + versionId">Open saved version</RouterLink>
  </AppCard>
</template>
