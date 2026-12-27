<script setup lang="ts">
import DraftPage from './DraftPage.vue';
import SettingsForm from './SettingsForm.vue';

defineProps<{ projectId: string; experimentId: string }>();
</script>

<template>
  <DraftPage
    v-slot="{ draft, parts, review }"
    :project-id="projectId"
    :experiment-id="experimentId"
  >
    <SettingsForm v-model:plan="draft.plan" :tasks="parts.tasks" :review="review" />
  </DraftPage>
</template>
