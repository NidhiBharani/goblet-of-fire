<script setup lang="ts">
import { useJudges } from '../tasks/judges';
import ErrorNote from '../ui/ErrorNote.vue';
const judge = defineModel<string | null>({ required: true });
const { data: judges, failure } = useJudges();
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <label
    >Judge
    <select v-model="judge" class="input">
      <option :value="null">As planned</option>
      <option
        v-for="j in judges?.filter((x) => x.eligible)"
        :key="j.modelEntryId"
        :value="j.modelEntryId"
      >
        {{ j.name }}
      </option>
    </select></label
  >
</template>
