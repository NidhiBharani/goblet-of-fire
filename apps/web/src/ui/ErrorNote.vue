<script setup lang="ts">
import { computed, ref } from 'vue';
import AppNote from './AppNote.vue';

type Retry = (() => unknown) | undefined;
const props = defineProps<{
  /** What could not be read, as "Runs", where nothing beside the note says it. */
  what?: string | undefined;
  /** Reads what failed again: the `retry` of each `useAnswer` the note speaks for. */
  retry?: Retry | Retry[];
}>();
const retries = computed(() => [props.retry].flat().filter((retry) => retry !== undefined));

const trying = ref(false);

async function tryAgain(): Promise<void> {
  trying.value = true;
  await Promise.allSettled(retries.value.map((retry) => retry()));
  trying.value = false;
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
        :disabled="trying"
        @click="tryAgain"
      >
        {{ trying ? 'Trying again' : 'Try again' }}
      </button></template
    ></AppNote
  >
</template>
