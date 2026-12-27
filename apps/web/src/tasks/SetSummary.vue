<script setup lang="ts">
import { counted } from '../ui/words';
import { useTaskSet } from './task-set';

/** Which version of a task set is in use, in a sentence for the top of the page. */
const props = defineProps<{ path: string; name?: string | undefined }>();
const { number, count, ready, failure } = useTaskSet(() => props.path);
</script>

<template>
  <span class="muted"
    ><template v-if="name">{{ name }}. </template><template v-if="failure">{{ failure }}</template
    ><template v-else-if="ready"
      >{{ number ? `Set version ${number} is in use.` : 'No set version is published.' }}
      <template v-if="count"
        >Version {{ number + 1 }} is a draft with {{ counted(count, 'change') }}.</template
      ></template
    ></span
  >
</template>
