<script setup lang="ts">
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import { ref, watch } from 'vue';
import { useAnswer } from '../api/use-answer';

/** Changes how many trials of a run go at once. */
const props = defineProps<{ concurrentTrials: number; busy: boolean }>();
const emit = defineEmits<{ change: [concurrentTrials: number] }>();
const { data: inForce } = useAnswer(() => '/experiment-limits', limitsInForceSchema);

const typed = ref(props.concurrentTrials);
watch(
  () => props.concurrentTrials,
  (saved) => (typed.value = saved),
);
</script>

<template>
  <section class="card stack" aria-labelledby="concurrent-trials">
    <h2 id="concurrent-trials">Concurrent trials</h2>
    <form @submit.prevent="emit('change', typed)">
      <div class="field">
        <label for="trials-at-once">Trials at once</label>
        <input
          id="trials-at-once"
          v-model.number="typed"
          type="number"
          min="1"
          step="1"
          required
          aria-describedby="trials-at-once-rule"
        />
      </div>
      <button class="button" type="submit" :disabled="busy">Update</button>
    </form>
    <p id="trials-at-once-rule" class="muted">
      <template v-if="inForce">Maximum {{ inForce.limits.concurrentTrials }}. </template>A change
      applies from the next trial that starts.
    </p>
  </section>
</template>

<style scoped>
form {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.field {
  flex: 1;
  max-width: 160px;
}
</style>
