<script setup lang="ts">
import { ref } from 'vue';
import { decisionsSchema, type Report, type Decisions } from '@goblet/api/report';
import { useSession, holds } from '../access/session';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import ActionNote from '../ui/ActionNote.vue';
import FormField from '../ui/FormField.vue';
import { configName } from './report';

const props = defineProps<{ report: Report; projectId: string; base: string }>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
const labels = { keep: 'Keep', drop: 'Drop', more_evidence: 'Request more evidence' };
const choice = ref<Decisions[number]['decision'] | ''>(''),
  reason = ref('');
const { busy, run, failure } = useAction();
function save() {
  return run(async () => {
    await callApi('POST', props.base + '/versions/' + String(props.report.number) + '/decisions', {
      body: { decision: choice.value, reason: reason.value.trim() },
      answer: decisionsSchema,
    });
    reason.value = '';
    choice.value = '';
    emit('saved');
  });
}
</script>
<template>
  <AppCard :title="report.decisions.length ? 'Decision' : 'Decision required'">
    <div v-for="(d, i) in report.decisions" :key="d.at + d.accountId">
      <h3 v-if="i === 1">Earlier decisions</h3>
      <strong>{{ labels[d.decision] }}</strong> · {{ d.name }} · {{ showMoment(d.at) }}
      <p class="quoted">{{ d.reason }}</p>
    </div>
    <div
      class="rows"
      v-if="report.decisions[0]?.decision === 'keep' && holds(session, 'chat.use', projectId)"
    >
      <RouterLink
        v-for="c in report.configs"
        :key="c.versionId"
        class="link"
        :to="{
          path: '/projects/' + projectId + '/chat',
          query: { config: c.versionId, agent: report.agents[0]?.id },
        }"
        >Test {{ configName(report, c.versionId) }} in chat{{
          holds(session, 'config.live', projectId) ? ' and make live' : ''
        }}</RouterLink
      >
    </div>
    <form class="stack" v-if="holds(session, 'report.decide', projectId)" @submit.prevent="save">
      <FormField label="Decision" v-slot="{ field }"
        ><select v-model="choice" v-bind="field" required>
          <option value="" disabled>Choose a decision</option>
          <option v-for="(label, key) in labels" :key="key" :value="key">{{ label }}</option>
        </select></FormField
      >
      <FormField label="Reason" v-slot="{ field }">
        <textarea v-bind="field" rows="3" required v-model="reason" />
      </FormField>
      <ActionNote :failure />
      <button class="button primary" :disabled="busy || !choice || !reason.trim()">
        Record decision
      </button>
    </form>
  </AppCard>
</template>
