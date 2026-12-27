<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { configListSchema } from '@goblet/api/config';
import type { TaskVersionAnswer } from '@goblet/api/task';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import ErrorNote from '../ui/ErrorNote.vue';
import { estimateSchema, cost, pending } from './judges';
const props = defineProps<{ base: string; task: TaskVersionAnswer }>();
const version = () => props.base + '/task-versions/' + props.task.versionId;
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
} = useAnswer(repliesPath, collection, (d) =>
  d?.pilots.some(
    (p) => !p.reply && !['graded', 'fault', 'timed_out', 'cancelled'].includes(p.state),
  )
    ? 2000
    : false,
);
const { data: configs, failure: configError } = useAnswer(
  () => props.base + '/configs',
  configListSchema,
);
const tests = z.array(
  z.object({
    state: z.string(),
    judgeCalibrated: z.boolean(),
    warnings: z.string().array(),
    consistency: z.object({ label: z.string(), inconsistent: z.string().array() }).nullable(),
  }),
);
const {
  data: jobs,
  readAgain: reload,
  failure: testError,
} = useAnswer(
  () => version() + '/rubric-tests',
  tests,
  (j) => (j?.some((t) => pending(t.state)) ? 1500 : false),
);
const last = computed(() => jobs.value?.[0]);
const good = computed(() => data.value?.replies.filter((r) => r.good).length ?? 0);
const bad = computed(() => (data.value?.replies.length ?? 0) - good.value);
const pilots = computed(() =>
  data.value?.pilots.filter((p) => !data.value?.replies.some((r) => r.trialId === p.id)),
);
const { run, busy, failure } = useAction();
const pilotEstimate = z.object({
  estimateId: z.string(),
  costUsd: z.number().nullable(),
  count: z.number(),
});
const estimate = estimateSchema.extend({ estimateId: z.string(), judgeCalibrated: z.boolean() });
const pilot = ref<z.infer<typeof pilotEstimate>>(),
  price = ref<z.infer<typeof estimate>>();
const configVersionId = ref(''),
  count = ref(1),
  quality = ref(true);
watch([configVersionId, count], () => {
  pilot.value = undefined;
});
function add(input: File[] | string, isGood: boolean) {
  return run(async () => {
    const replies =
      typeof input === 'string'
        ? [{ trialId: input, good: isGood }]
        : await Promise.all(input.map(async (f) => ({ reply: await f.text(), good: isGood })));
    await callApi('POST', repliesPath(), { body: { replies }, answer: collection });
    price.value = undefined;
    await readAgain();
  });
}
function upload(event: Event) {
  const el = event.target;
  if (el instanceof HTMLInputElement && el.files?.length) {
    void add(Array.from(el.files), quality.value);
    el.value = '';
  }
}
function collect() {
  return run(async () => {
    const url = version() + '/pilot-trials';
    const body = { count: count.value, configVersionId: configVersionId.value };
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
function test() {
  return run(async () => {
    const url = version() + '/rubric-tests';
    if (!price.value) {
      price.value = await callApi('POST', url + '/estimate', { answer: estimate, body: {} });
      return;
    }
    await callApi('POST', url, {
      answer: z.object({ id: z.string() }),
      body: { estimateId: price.value.estimateId },
    });
    price.value = undefined;
    await reload();
  });
}
</script>
<template>
  <AppCard>
    <h2>Test replies · Version {{ task.number }}</h2>
    <p>
      {{ good + bad }} collected · {{ good }} good, {{ bad }} bad. Each is marked three times. Pilot
      trials never count in an experiment.
    </p>
    <p v-if="!bad">Add bad replies.</p>
    <p v-else-if="!good">Add good replies.</p>
    <p v-else-if="good + bad >= 5">Balanced set</p>
    <p v-if="good + bad < 5">Collect at least five replies.</p>
    <label
      >Upload as
      <select v-model="quality" class="input">
        <option :value="true">Good</option>
        <option :value="false">Bad</option>
      </select></label
    >
    <label
      >Upload replies, one text file each
      <input type="file" multiple :disabled="busy" @change="upload"
    /></label>
    <details>
      <summary>Collected replies</summary>
      <p v-for="r in data?.replies" :key="r.id">{{ r.good ? 'Good' : 'Bad' }} · {{ r.reply }}</p>
    </details>
    <div class="page-actions">
      <label
        >Pilot config
        <select v-model="configVersionId" class="input" :disabled="busy">
          <option value="">Choose config</option>
          <option v-for="c in configs" :key="c.versionId" :value="c.versionId">
            {{ c.name }} v{{ c.number }}
          </option>
        </select></label
      >
      <label
        >Trials
        <input v-model.number="count" class="input" type="number" min="1" max="20" :disabled="busy"
      /></label>
    </div>
    <p v-if="pilot">
      Estimated for {{ pilot.count }} ·
      {{ pilot.costUsd === null ? 'Cost unknown' : '$' + pilot.costUsd }}
    </p>
    <button class="button" :disabled="busy || !configVersionId" @click="collect">
      {{ pilot ? 'Start pilot run' : 'Estimate pilot cost' }}
    </button>
    <div v-for="p in pilots" :key="p.id" class="stack">
      <p>Pilot · {{ p.state }} · {{ p.reply }}</p>
      <div v-if="p.reply" class="page-actions">
        <button class="button" :disabled="busy" @click="add(p.id, true)">Use as good</button
        ><button class="button" :disabled="busy" @click="add(p.id, false)">Use as bad</button>
      </div>
    </div>
    <p v-if="price">
      Estimated · {{ cost(price) }} {{ price.judgeCalibrated ? '' : '· Judge not calibrated' }}
    </p>
    <button
      class="button primary"
      :disabled="busy || !good || !bad || good + bad < 5 || !!(last && pending(last.state))"
      @click="test"
    >
      {{ price ? 'Test rubric' : 'Estimate rubric test cost' }}
    </button>
    <template v-if="last">
      <p>
        Rubric test · {{ last.state }} · {{ last.consistency?.label }}
        {{ last.judgeCalibrated ? '' : '· Judge not calibrated' }}
      </p>
      <ErrorNote v-for="id in last.consistency?.inconsistent" :key="id"
        >Marked both ways · {{ task.criteria.find((c) => c.id === id)?.text ?? id }}</ErrorNote
      >
      <p v-for="w in last.warnings" :key="w">{{ w }}</p>
    </template>
    <ErrorNote v-if="failure || readError || configError || testError">{{
      failure || readError || configError || testError
    }}</ErrorNote>
  </AppCard>
</template>
