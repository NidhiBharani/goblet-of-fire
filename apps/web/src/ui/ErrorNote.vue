<script setup lang="ts">
import { computed } from 'vue';
import AppNote from './AppNote.vue';

type Retry = (() => unknown) | undefined;
const props = defineProps<{
  /** What could not be read, as "Runs", where nothing beside the note says it. */
  what?: string | undefined;
  /** Reads what failed again: the `retry` of each `useAnswer` the note speaks for. */
  retry?: Retry | Retry[];
}>();
const retries = computed(() => [props.retry].flat().filter((retry) => retry !== undefined));

function tryAgain(): void {
  for (const retry of retries.value) retry();
}
</script>

<template>
  <AppNote tone="bad" announce
    ><template v-if="what"
      ><b>{{ what }} could not be loaded.</b>{{ ' ' }}</template
    ><slot /><template v-if="$slots.actions || retries.length" #actions
      ><slot name="actions" /><button
        v-if="retries.length"
        class="button"
        type="button"
        @click="tryAgain"
      >
        Try again
      </button></template
    ></AppNote
  >
</template>
