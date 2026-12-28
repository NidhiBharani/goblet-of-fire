<script setup lang="ts">
import PlaygroundPage from './PlaygroundPage.vue';
defineProps<{ projectId: string }>();
</script>
<template>
  <PlaygroundPage :project-id />
</template>
