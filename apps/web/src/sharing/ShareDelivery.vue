<script setup lang="ts">
import { z } from 'zod';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ path: string }>();
const {
  data,
  failure,
  retry: retryData,
} = useAnswer(
  () => props.path,
  z.object({ state: z.enum(['waiting', 'failed', 'sent']), tries: z.number() }),
  (status) => (status?.state === 'waiting' ? 1500 : false),
);
</script>
<template>
  <ErrorNote v-if="failure" :retry="retryData">{{ failure }}</ErrorNote>
  <ErrorNote v-else-if="data?.state === 'failed'"
    >Email delivery failed. Ask an admin to send it again from Setup.</ErrorNote
  >
  <AppNote v-else-if="data?.state === 'sent'" tone="good" announce>Email sent.</AppNote>
  <ErrorNote v-else-if="data?.tries"
    >Delivery failed. The platform will retry automatically.</ErrorNote
  >
  <AppNote v-else announce>Email queued.</AppNote>
</template>
