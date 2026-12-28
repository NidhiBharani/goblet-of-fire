<script setup lang="ts">
import { useJudges } from '../tasks/judges';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
const judge = defineModel<string | null>({ required: true });
const { data: judges, failure } = useJudges();
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <FormField v-slot="{ field }" label="Judge">
    <select v-bind="field" v-model="judge">
      <option :value="null">As planned</option>
      <option
        v-for="j in judges?.filter((x) => x.eligible)"
        :key="j.modelEntryId"
        :value="j.modelEntryId"
      >
        {{ j.name }}
      </option>
    </select>
  </FormField>
</template>
