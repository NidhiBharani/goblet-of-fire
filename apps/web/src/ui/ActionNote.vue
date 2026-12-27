<script setup lang="ts">
import AppNote from './AppNote.vue';
import ErrorNote from './ErrorNote.vue';

/** How the last action went, beside what started it: why it failed, or that it is done. */
defineProps<{ failure?: string | undefined; notice?: string | undefined }>();
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <AppNote v-else-if="notice" tone="good" announce>{{ notice }}</AppNote>
</template>
