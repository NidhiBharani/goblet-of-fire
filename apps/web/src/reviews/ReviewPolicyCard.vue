<script setup lang="ts">
import { policySchema, type ReviewPolicy } from '@goblet/api/reviews';
import { assignmentsSchema } from '@goblet/api/models';
import { ref, watch } from 'vue';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import { modes } from '../tasks/modes';
import AppCard from '../ui/AppCard.vue';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormRow from '../ui/FormRow.vue';
const props = defineProps<{ projectId: string }>();
const path = () => '/projects/' + props.projectId + '/review-policy';
const { data, failure: readError, readAgain } = useAnswer(path, policySchema);
const { data: models, failure: modelError } = useAnswer(
  () => '/model-assignments',
  assignmentsSchema,
);
const policy = ref<ReviewPolicy>();
watch(
  data,
  (value) => {
    if (value && !policy.value) policy.value = { ...value };
  },
  { immediate: true },
);
const { busy, run, failure, notice } = useAction();
function save() {
  return run(async () => {
    await callApi('PUT', path(), { answer: policySchema, body: policy.value });
    await readAgain();
    return 'Review settings saved.';
  });
}
</script>
<template>
  <AppCard title="Review">
    <ErrorNote v-if="readError || modelError">{{ readError || modelError }}</ErrorNote>
    <template v-if="policy">
      <FormRow v-slot="{ labelledBy }" label="Starting mode"
        ><select v-model="policy.startingMode" :aria-labelledby="labelledBy" class="input">
          <option v-for="(label, id) in modes" :key="id" :value="id">{{ label }}</option>
        </select></FormRow
      >
      <FormRow v-slot="{ labelledBy }" label="Incomplete review"
        ><select v-model="policy.incompleteReview" :aria-labelledby="labelledBy" class="input">
          <option value="block">Block the experiment</option>
          <option value="warn">Warn before starting</option>
          <option value="record">Record only</option>
        </select></FormRow
      >
      <FormRow label="AI reviewer"
        ><RouterLink class="link" to="/models#assignments">{{
          models?.ai_reviewer?.name ?? models?.judge?.name ?? 'Model assignments'
        }}</RouterLink></FormRow
      >
      <div class="page-actions">
        <button class="button" :disabled="busy" @click="save">Save review settings</button>
      </div>
      <ActionNote :failure :notice />
    </template>
  </AppCard>
</template>
