<script setup lang="ts">
import { computed, ref } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string; kind: 'configs' | 'profiles'; id: string }>();
const session = useSession();
const destinations = computed(() =>
  session.value?.projects.filter(
    (p) =>
      p.id !== props.projectId &&
      holds(session.value, props.kind === 'configs' ? 'config.edit' : 'profile.edit', p.id),
  ),
);
const destination = ref('');
const { busy, failure, notice, run } = useAction();
function copy() {
  return run(async () => {
    const { name } = await callApi(
      'POST',
      `/projects/${props.projectId}/${props.kind}/${props.id}/copy`,
      { body: { projectId: destination.value }, answer: z.object({ name: z.string() }) },
    );
    return (
      name +
      ' copied to ' +
      (destinations.value?.find((p) => p.id === destination.value)?.name ?? 'project')
    );
  });
}
</script>
<template>
  <form v-if="destinations?.length" class="page-actions" @submit.prevent="copy">
    <select v-model="destination" aria-label="Destination project" :disabled="busy" required>
      <option value="">Destination project</option>
      <option v-for="p in destinations" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
    <button class="button" :disabled="busy || !destination">Copy latest version</button>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote><AppNote
      v-if="notice"
      tone="good"
      announce
      >{{ notice }}</AppNote
    >
  </form>
</template>
