<script setup lang="ts">
import { changedFilesSchema } from '@goblet/api/insight';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import FileChanges from './FileChanges.vue';

/** The changed files of a finished trial, with what stood in them before and after. */
const props = defineProps<{ address: string }>();
const { data, failure, retry } = useAnswer(() => props.address + '/files', changedFilesSchema);
</script>

<template>
  <AppCard title="Changed files">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <FileChanges v-else :changes="data" />
  </AppCard>
</template>
