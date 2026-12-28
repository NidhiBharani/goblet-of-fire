<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import EarlierExperiments from './EarlierExperiments.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const route = useRoute();
// A published version keeps the earlier verdicts as they were at publication.
const { data: report } = useAnswer(
  () => {
    const version = route.query.version;
    const path = '/projects/' + props.projectId + '/experiments/' + props.experimentId + '/report';
    return typeof version === 'string' && version && version !== 'draft'
      ? path + '/versions/' + encodeURIComponent(version)
      : path;
  },
  experimentSchema.pick({ earlierExperiments: true }),
);
</script>
<template>
  <EarlierExperiments v-if="report" :project-id :earlier="report.earlierExperiments" />
</template>
