<script setup lang="ts">
import { decisionsSchema, type Decisions, type Report } from '@goblet/api/report';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { deployments, channelName } from '../chat/deployments';
import { useAction } from '../api/use-action';
import type { PlanLabels } from '../experiments/plan-labels';
import { showMoment } from '../experiments/show-moment';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import OptionCards from '../ui/OptionCards.vue';
import StateBadge from '../ui/StateBadge.vue';
import { savedPairOf, useMatrixLibrary } from '../experiments/matrix';
import { configVersionName } from '../ui/words';

/** The decision on one published version, the ones it replaced, and what a Keep leads to. */
const props = defineProps<{
  report: Report;
  labels: PlanLabels;
  projectId: string;
  base: string;
}>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
type Decision = Decisions[number]['decision'];
const names: Record<Decision, string> = {
  keep: 'Keep',
  drop: 'Drop',
  more_evidence: 'Request more evidence',
};
const options: { value: Decision; name: string; text: string }[] = [
  { value: 'keep', name: names.keep, text: 'Try the selected version in Playground' },
  { value: 'drop', name: names.drop, text: 'No change to what is live' },
  { value: 'more_evidence', name: names.more_evidence, text: 'Decide after another run' },
];
const configs = computed(() =>
  props.report.configs.toSorted(
    (a, b) => props.labels.place(a.versionId) - props.labels.place(b.versionId),
  ),
);
const { library } = useMatrixLibrary(props.projectId);
const playable = computed(() =>
  configs.value.flatMap((c) => {
    const saved = library.value;
    if (!saved) return [];
    const pair = savedPairOf(c, saved);
    if (!pair) return [];
    const model = saved.models.find((v) => v.versionId === pair.modelConfigVersionId);
    const harness = saved.harnesses.find((v) => v.versionId === pair.harnessConfigVersionId);
    return model && harness
      ? [
          {
            pair,
            id: c.versionId,
            name: configVersionName(model) + ' / ' + configVersionName(harness),
          },
        ]
      : [];
  }),
);
// Current availability is separate from the published evidence and never printed.
const { data: available } = useAnswer(
  () =>
    holds(session.value, 'deployment.view', props.projectId)
      ? '/projects/' + props.projectId + '/deployments'
      : undefined,
  deployments,
);
const serving = computed(() =>
  available.value?.flatMap((d) => {
    const config = configs.value.find((c) => c.contentHash === d.contentHash);
    return config && d.enabled ? [{ ...d, config: props.labels.name(config.versionId) }] : [];
  }),
);
const current = computed(() => props.report.decisions[0]);
const earlier = computed(() => props.report.decisions.slice(1));
const mayDecide = computed(() => holds(session.value, 'report.decide', props.projectId));
const changing = ref(false);
const choice = ref<Decision>();
const reason = ref('');
const { busy, run, failure } = useAction();
function save() {
  return run(async () => {
    await callApi('POST', props.base + '/versions/' + String(props.report.number) + '/decisions', {
      body: { decision: choice.value, reason: reason.value.trim() },
      answer: decisionsSchema,
    });
    reason.value = '';
    choice.value = undefined;
    changing.value = false;
    emit('saved');
  });
}
</script>

<template>
  <AppCard title="Decision">
    <template v-if="!current" #aside
      ><StateBadge tone="warn">Decision required</StateBadge></template
    >
    <div v-if="current" class="text">
      <b>{{ names[current.decision] }}</b>
      <span class="muted"> {{ current.name }}, {{ showMoment(current.at) }}</span>
      <p>{{ current.reason }}</p>
    </div>
    <p v-else-if="!mayDecide" class="muted">A decision maker has not decided yet.</p>
    <div v-if="holds(session, 'chat.use', projectId)" class="next screen-only">
      <RouterLink
        v-for="c in playable"
        :key="c.id"
        class="link"
        :to="{
          path: '/projects/' + projectId + '/playground',
          query: c.pair,
        }"
        >Try {{ c.name }} in Playground</RouterLink
      >
    </div>
    <div v-if="serving?.length" class="next screen-only">
      <b>Live now</b>
      <p v-for="d in serving" :key="d.id">
        <RouterLink
          class="link"
          :to="{
            path: '/projects/' + projectId + '/' + d.channel + '-deployments',
            query: { deployment: d.id },
          }"
          >{{ channelName(d.channel) }} · {{ d.name }}</RouterLink
        >
        <span class="muted"> · {{ d.config }}</span>
      </p>
    </div>
    <button
      v-if="current && mayDecide && !changing"
      class="button screen-only"
      type="button"
      @click="changing = true"
    >
      Change decision
    </button>
    <form
      v-if="mayDecide && (!current || changing)"
      class="stack screen-only"
      @submit.prevent="save"
    >
      <OptionCards
        label="Decision"
        :options
        :chosen="choice"
        :disabled="busy"
        @choose="choice = $event"
      />
      <FormField v-slot="{ field }" label="Reason">
        <textarea v-bind="field" v-model="reason" rows="3" required />
      </FormField>
      <ActionNote :failure />
      <div class="page-actions">
        <button class="button primary" :disabled="busy || !choice || !reason.trim()">
          Record decision
        </button>
        <button v-if="current" class="button" type="button" @click="changing = false">
          Cancel
        </button>
      </div>
    </form>
    <div v-if="earlier.length" class="earlier">
      <h3>Earlier decisions</h3>
      <ul class="rows">
        <li v-for="d in earlier" :key="d.at + d.accountId" class="text">
          {{ names[d.decision] }}
          <span class="muted"> {{ d.name }}, {{ showMoment(d.at) }}</span>
          <p>{{ d.reason }}</p>
        </li>
      </ul>
    </div>
  </AppCard>
</template>

<style scoped>
.text {
  overflow-wrap: anywhere;
}

.text .muted {
  margin-left: 4px;
}

.text p {
  margin-top: 2px;
  white-space: pre-line;
}

@media screen {
  .next {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
}
.earlier {
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.rows > :last-child {
  padding-bottom: 0;
}
</style>
