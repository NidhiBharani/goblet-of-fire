<script setup lang="ts">
import { changedFilesSchema } from '@goblet/api/insight';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import FileChanges from './FileChanges.vue';
const props = defineProps<{ address: string }>();
const { data, failure } = useAnswer(() => props.address + '/files', changedFilesSchema);
</script>
<template>
  <AppCard title="Changed files">
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <FileChanges v-else-if="data" :changes="data" />
    <LoadingState v-else />
  </AppCard>
</template>
