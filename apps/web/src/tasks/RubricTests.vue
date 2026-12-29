<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import PairPicker from '../configs/PairPicker.vue';
import type { ConfigPair } from '@goblet/api/config';
import type { TaskVersionAnswer } from '@goblet/api/task';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { showCost } from '../trials/trace-figures';
import { nameCriteria } from '../reviews/review';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FileButton from '../ui/FileButton.vue';
import FormField from '../ui/FormField.vue';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import { estimateSchema, cost, pending } from './judges';
import { workState } from './states';
import StateTag from './StateTag.vue';

/** The replies a rubric is tried on, collecting more of them, and how steadily the judge marks them. */
const props = defineProps<{ base: string; task: TaskVersionAnswer }>();
const version = () => props.base + '/task-versions/' + props.task.versionId;
const rubrics = computed(() =>
  [
    ...props.task.steps.map((step, i) => ({
      index: i + 1,
      criteria: step.criteria,
      label: 'Step ' + String(i + 1),
    })),
    { index: 0, criteria: props.task.criteria, label: 'Task assessment' },
  ].filter((r) => r.criteria.length),
);
const step = ref(rubrics.value[0]?.index ?? 0);
const scope = computed(() => (step.value ? { step: step.value } : {}));
const repliesPath = () => props.base + '/tasks/' + props.task.taskId + '/test-replies';
const collection = z.object({
  replies: z.array(
    z.object({
      id: z.string(),
      good: z.boolean(),
      reply: z.string(),
      trialId: z.string().nullable(),
    }),
  ),
  pilots: z.array(z.object({ id: z.string(), state: z.string(), reply: z.string().nullable() })),
});
const {
  data,
  readAgain,
  failure: readError,
  retry,
} = useAnswer(
  () => repliesPath() + (step.value ? '?step=' + String(step.value) : ''),
  collection,
  (d) =>
    d?.pilots.some(
      (p) => !p.reply && !['graded', 'fault', 'timed_out', 'cancelled'].includes(p.state),
    )
      ? 2000
      : false,
);

const tests = z.array(
  z.object({
    state: z.string(),
    step: z.number().nullable(),
    judgeCalibrated: z.boolean(),
    warnings: z.string().array(),
    consistency: z.object({ label: z.string(), inconsistent: z.string().array() }).nullable(),
  }),
);
const {
  data: jobs,
  readAgain: reload,
  failure: testError,
  retry: retryJobs,
} = useAnswer(
  () => version() + '/rubric-tests',
  tests,
  (j) => (j?.some((t) => pending(t.state)) ? 1500 : false),
);
const criteria = computed(() => rubrics.value.find((r) => r.index === step.value)?.criteria ?? []);
const last = computed(() => jobs.value?.find((j) => (j.step ?? 0) === step.value));
const good = computed(() => data.value?.replies.filter((r) => r.good).length ?? 0);
const bad = computed(() => (data.value?.replies.length ?? 0) - good.value);
const pilots = computed(() =>
  data.value?.pilots.filter((p) => !data.value?.replies.some((r) => r.trialId === p.id)),
);
/** What the set still needs before the judge is tried on it. */
const need = computed(() => {
  if (!bad.value) return 'Add bad replies.';
  if (!good.value) return 'Add good replies.';
  return good.value + bad.value < 5 ? 'Collect at least five replies.' : undefined;
});
const { run, busy, failure } = useAction();
const pilotEstimate = z.object({
  estimateId: z.string(),
  costUsd: z.number().nullable(),
  count: z.number(),
});
const estimate = estimateSchema.extend({ estimateId: z.string(), judgeCalibrated: z.boolean() });
const pilot = ref<z.infer<typeof pilotEstimate>>(),
  price = ref<z.infer<typeof estimate>>();
const pair = ref<ConfigPair>(),
  count = ref(1);
watch([pair, count], () => {
  pilot.value = undefined;
});
function add(input: File[] | string, isGood: boolean) {
  return run(async () => {
    const replies =
      typeof input === 'string'
        ? [{ trialId: input, good: isGood }]
        : await Promise.all(input.map(async (f) => ({ reply: await f.text(), good: isGood })));
    await callApi('POST', repliesPath(), { body: { ...scope.value, replies }, answer: collection });
    price.value = undefined;
    await readAgain();
  });
}
function collect() {
  return run(async () => {
    const url = version() + '/pilot-trials';
    const body = { count: count.value, ...pair.value };
    if (!pilot.value) {
      pilot.value = await callApi('POST', url + '/estimate', { answer: pilotEstimate, body });
      return;
    }
    await callApi('POST', url, {
      answer: z.array(z.object({ id: z.string() })),
      body: { ...body, estimateId: pilot.value.estimateId },
    });
    pilot.value = undefined;
    await readAgain();
  });
}
watch(step, () => {
  price.value = undefined;
});
function test() {
  return run(async () => {
    const url = version() + '/rubric-tests';
    if (!price.value) {
      price.value = await callApi('POST', url + '/estimate', {
        answer: estimate,
        body: scope.value,
      });
      return;
    }
    await callApi('POST', url, {
      answer: z.object({ id: z.string() }),
      body: { ...scope.value, estimateId: price.value.estimateId },
    });
    price.value = undefined;
    await reload();
  });
}
</script>
<template>
  <AppCard title="Test replies">
    <template #aside>Version {{ task.number }}</template>
    <FormField v-slot="{ field }" label="Rubric to test">
      <select v-bind="field" v-model="step" :disabled="busy">
        <option v-for="r in rubrics" :key="r.index" :value="r.index">{{ r.label }}</option>
      </select>
    </FormField>
    <p>{{ good + bad }} collected: {{ good }} good, {{ bad }} bad. Each is marked three times.</p>
    <AppNote v-if="data" :tone="need ? 'warn' : 'good'">{{ need ?? 'Balanced set' }}</AppNote>
    <div class="page-actions">
      <FileButton
        v-for="isGood in [true, false]"
        :key="String(isGood)"
        :label="isGood ? 'Upload good replies' : 'Upload bad replies'"
        accept="text/*"
        multiple
        :disabled="busy"
        @choose="add($event, isGood)"
      />
    </div>
    <p class="muted">One text file for each reply.</p>
    <details v-if="data?.replies.length">
      <summary>Collected replies</summary>
      <ul class="rows">
        <li v-for="r in data.replies" :key="r.id">
          <StateBadge :tone="r.good ? 'good' : 'bad'">{{ r.good ? 'Good' : 'Bad' }}</StateBadge>
          <p class="reply">{{ r.reply.trim() }}</p>
        </li>
      </ul>
    </details>

    <h3>Collect from a pilot run</h3>
    <div class="fields">
      <PairPicker v-model="pair" :base prefix="Pilot" :disabled="busy" />
      <FormField v-slot="{ field }" label="Trials">
        <input
          v-bind="field"
          v-model.number="count"
          type="number"
          min="1"
          max="20"
          :disabled="busy"
        />
      </FormField>
    </div>
    <p v-if="pilot">
      {{ counted(pilot.count, 'trial') }},
      {{ pilot.costUsd === null ? 'cost unknown' : showCost(pilot.costUsd) }}.
    </p>
    <button class="button" :disabled="busy || !pair" @click="collect">
      {{ pilot ? 'Start pilot run' : 'Estimate pilot cost' }}
    </button>
    <p class="muted">Pilot trials never count in an experiment.</p>
    <ul v-if="pilots?.length" class="rows">
      <li v-for="p in pilots" :key="p.id" class="stack">
        <StateTag :state="workState(p.state)" />
        <template v-if="p.reply">
          <p class="reply">{{ p.reply.trim() }}</p>
          <div class="page-actions">
            <button class="button" :disabled="busy" @click="add(p.id, true)">Use as good</button
            ><button class="button" :disabled="busy" @click="add(p.id, false)">Use as bad</button>
          </div>
        </template>
      </li>
    </ul>

    <h3>Rubric test</h3>
    <template v-if="last">
      <div class="page-actions">
        <StateTag :state="workState(last.state)" />
        <span v-if="last.consistency">{{ last.consistency.label }} marked the same each time</span>
      </div>
      <StateLine v-for="id in last.consistency?.inconsistent" :key="id" tone="warn"
        >Marked both ways: {{ criteria.find((c) => c.id === id)?.text ?? id }}</StateLine
      >
      <StateLine v-for="w in last.warnings" :key="w" tone="warn">{{
        nameCriteria(w, criteria)
      }}</StateLine>
      <StateLine v-if="!last.judgeCalibrated" tone="warn">The judge is not calibrated.</StateLine>
    </template>
    <p v-if="price">
      {{ cost(price) }}. {{ price.judgeCalibrated ? '' : 'The judge is not calibrated.' }}
    </p>
    <button
      class="button"
      :class="{ primary: price }"
      :disabled="busy || !!need || !!(last && pending(last.state))"
      @click="test"
    >
      {{ price ? 'Test rubric' : 'Estimate rubric test cost' }}
    </button>
    <ErrorNote v-if="failure || readError || testError" :retry="[retry, retryJobs]">{{
      failure || readError || testError
    }}</ErrorNote>
  </AppCard>
</template>

<style scoped>
.reply {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
