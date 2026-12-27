<script setup lang="ts">
import { z } from 'zod';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ path: string }>();
const { data, failure } = useAnswer(
  () => props.path,
  z.object({ state: z.enum(['waiting', 'failed', 'sent']), tries: z.number() }),
  (status) => (status?.state === 'waiting' ? 1500 : false),
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <ErrorNote v-else-if="data?.state === 'failed'"
    >Email delivery failed. Ask an admin to send it again from Setup.</ErrorNote
  >
  <p v-else-if="data?.state === 'sent'" role="status">Email sent.</p>
  <p v-else-if="data?.tries" role="alert">
    Delivery failed. The platform will retry automatically.
  </p>
  <p v-else role="status">Email queued.</p>
</template>
