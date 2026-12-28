<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import { useId } from 'vue';
import { useAwaitingDiagnosis, type AwaitingDiagnosis } from './awaiting-diagnosis';
import ChoiceButtons from '../ui/ChoiceButtons.vue';

/** The filter of every view that shows a pass rate or a verdict. The choice is in the address. */
defineProps<{
  /** How many trials are Failed: awaiting diagnosis. */
  count?: number;
  linkTrials?: boolean;
}>();

const { choice, choose } = useAwaitingDiagnosis();
const label = useId();
const choices: { value: AwaitingDiagnosis; name: string }[] = [
  { value: 'counted-as-failures', name: 'Counted as failures' },
  { value: 'left-out', name: 'Left out' },
];
</script>

<template>
  <div class="filter" role="group" :aria-labelledby="label">
    <span class="muted">
      <span :id="label">Awaiting diagnosis</span
      ><template v-if="count !== undefined"
        >:
        <TrialsLink v-if="linkTrials && count" :filters="{ only: 'awaiting' }">{{
          count.toLocaleString('en')
        }}</TrialsLink><template v-else>{{
          count === 0 ? 'none' : count.toLocaleString('en')
        }}</template></template
      >
    </span>
    <ChoiceButtons v-if="count !== 0" :choices="choices" :chosen="choice" @choose="choose" />
  </div>
</template>

<style scoped>
.filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}
</style>
