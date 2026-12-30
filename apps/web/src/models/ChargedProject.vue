<script setup lang="ts">
import { computed } from 'vue';
import { useSession } from '../access/session';
import FormField from '../ui/FormField.vue';

/** The project that pays for model calls outside an experiment: the person's first one, until they choose. */
defineProps<{ label: string; disabled?: boolean }>();
const projectId = defineModel<string | undefined>({ required: true });
const session = useSession();
const projects = computed(() => session.value?.projects.filter((p) => !p.demo) ?? []);
projectId.value ??= projects.value[0]?.id;
</script>

<template>
  <FormField v-slot="{ field }" :label>
    <select v-bind="field" v-model="projectId" required :disabled>
      <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
    </select>
  </FormField>
</template>
