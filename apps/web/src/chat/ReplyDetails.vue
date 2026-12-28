<script setup lang="ts">
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { showCount, showCost, showDuration } from '../trials/trace-figures';
import TrialTimeline from '../trials/TrialTimeline.vue';
import { details } from './answers';

const props = defineProps<{ path: string }>();
const { data, failure, retry } = useAnswer(() => props.path, details);
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <dl class="values">
      <dt>Time</dt>
      <dd>{{ data.seconds === null ? 'Unknown' : showDuration(data.seconds * 1000) }}</dd>
      <dt>Tokens</dt>
      <dd>{{ data.tokens === null ? 'Unknown' : showCount(data.tokens) }}</dd>
      <dt>Cost</dt>
      <dd>{{ data.cost === null ? 'Unknown' : showCost(data.cost) }}</dd>
    </dl>
    <div class="steps" tabindex="0" role="region" aria-label="Reply steps">
      <TrialTimeline :trace="data.steps" attempt-ended chat />
    </div>
  </template>
</template>
<style scoped>
.steps {
  max-height: 310px;
  overflow: auto;
  overflow-wrap: anywhere;
}
.steps :deep(li) {
  grid-template-columns: 22px 40px minmax(0, 1fr);
}
.steps :deep(.body) {
  grid-column: 1/-1;
}
.steps :deep(.values) {
  grid-template-columns: 100px minmax(0, 1fr);
}
</style>
