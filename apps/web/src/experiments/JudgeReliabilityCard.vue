<script setup lang="ts">
import { validitySchema } from '@goblet/api/validity';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';

/** Why the judge of a locked plan can be trusted, and how many of its tasks were reviewed. */
const props = defineProps<{ projectId: string; experimentId: string }>();

const session = useSession();
const {
  data: validity,
  failure,
  retry,
} = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}/validity`,
  validitySchema,
);
const judge = computed(() => validity.value?.judge);
</script>

<template>
  <AppCard title="Judge reliability">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!validity" />
    <dl v-if="validity" class="values">
      <dt>Judge</dt>
      <dd v-if="!judge">None used. No task has a rubric, so checks score every task.</dd>
      <template v-else>
        <dd>
          {{ judge.name
          }}{{
            judge.realModel && judge.realModel !== judge.name ? `, really ${judge.realModel}` : ''
          }}
        </dd>
        <dt>Config visible</dt>
        <dd>No. It is given the task, its answer, the rubric and the reply.</dd>
        <dt>Human agreement</dt>
        <dd>
          <template v-if="judge.agreement"
            >{{ Number(judge.agreement.percent.toFixed(1)) }}% of
            {{ judge.agreement.total }} marks</template
          ><template v-else>No calibration recorded before the run</template
          ><template v-if="holds(session, 'model.view')"
            >,
            <RouterLink class="link" to="/judge-calibration">view calibration</RouterLink></template
          >
        </dd>
      </template>
      <dt>Tasks reviewed</dt>
      <dd>{{ validity.tasks.reviewed }} of {{ validity.tasks.total }}</dd>
    </dl>
  </AppCard>
</template>

<style scoped>
.values {
  --label-width: 130px;
}
</style>
