<script setup lang="ts">
import ErrorNote from './ErrorNote.vue';
import PageHead from './PageHead.vue';

/** A page whose thing could not be read: what it would have been, the way back and why it failed. */
type Retry = (() => unknown) | undefined;
defineProps<{ title: string; retry?: Retry | Retry[] }>();
</script>

<template>
  <PageHead :title
    ><template v-if="$slots.breadcrumb" #breadcrumb
      ><slot name="breadcrumb" /> / {{ title }}</template
    ></PageHead
  >
  <ErrorNote :what="title" :retry><slot /></ErrorNote>
</template>
