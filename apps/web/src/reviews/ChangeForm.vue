<script setup lang="ts">
import { ref } from 'vue';
import { checks, type Finding, type ReviewCheck } from '@goblet/api/reviews';
import { taskParts } from '@goblet/api/trail';
import FormField from '../ui/FormField.vue';
import { titles, type Edit } from './review';
const props = defineProps<{ check?: ReviewCheck; finding?: Finding; busy: boolean }>();
const emit = defineEmits<{ edit: [edit: Edit]; close: [] }>();
const selected = ref(props.check ?? 'prompt');
const original = props.finding?.replacement ?? props.finding?.suggestion;
const part = ref(original?.part ?? (selected.value === 'scoring' ? 'criteria' : 'question'));
const reason = ref(props.finding?.decisionReason ?? props.finding?.reason ?? '');
const old = ref(original?.old ?? '');
const replacement = ref(original?.new ?? '');
function save() {
  const body = {
    reason: reason.value,
    suggestion: { part: part.value, old: old.value, new: replacement.value },
  };
  const success = () => {
    emit('close');
  };
  if (props.check)
    emit('edit', {
      path: props.finding ? '/findings/' + props.finding.id : '/answers/' + props.check,
      method: 'PUT',
      body: { ...body, decision: 'change' },
      success,
    });
  else emit('edit', { path: '/findings', body: { ...body, check: selected.value }, success });
}
</script>
<template>
  <form class="stack" @submit.prevent="save">
    <FormField v-if="!check" v-slot="{ field }" label="Check"
      ><select v-model="selected" v-bind="field">
        <option v-for="key in checks" :key="key" :value="key">{{ titles[key] }}</option>
      </select></FormField
    >
    <FormField v-slot="{ field }" label="Requested change">
      <textarea v-model="reason" v-bind="field" required />
    </FormField>
    <FormField v-slot="{ field }" label="Task part"
      ><select v-model="part" v-bind="field">
        <option v-for="key in taskParts" :key="key">{{ key }}</option>
      </select></FormField
    >
    <FormField v-slot="{ field }" label="Original text" hint="Copy the exact words to replace.">
      <textarea v-model="old" v-bind="field" />
    </FormField>
    <FormField v-slot="{ field }" label="Suggested text">
      <textarea v-model="replacement" v-bind="field" />
    </FormField>
    <div class="page-actions">
      <button class="button" :disabled="busy || !reason.trim() || old === replacement">
        {{ check ? 'Save change' : 'Save issue' }}</button><button
        type="button"
        class="link"
        @click="emit('close')"
      >
        Cancel
      </button>
    </div>
  </form>
</template>
