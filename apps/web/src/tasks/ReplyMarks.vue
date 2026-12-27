<script setup lang="ts">
defineProps<{ criteria: { id: string; text: string; required: boolean }[]; locked: boolean }>();
const marks = defineModel<{ id: string; met: boolean | null; note: string }[]>({ required: true });
</script>
<template>
  <div v-for="(m, i) in marks" :key="m.id" class="stack">
    <b>{{ criteria[i]?.text }} {{ criteria[i]?.required ? '· Required' : '' }}</b>
    <div class="page-actions">
      <select v-model="m.met" :disabled="locked" class="input" :aria-label="'Mark ' + m.id">
        <option :value="null" disabled>Choose mark</option>
        <option :value="true">Met</option>
        <option :value="false">Not met</option>
      </select>
      <input
        v-model="m.note"
        class="input"
        :disabled="locked"
        :aria-label="'Human note ' + m.id"
        placeholder="Human note"
      />
    </div>
  </div>
</template>
