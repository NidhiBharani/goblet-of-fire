<script setup lang="ts">
import { Check } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { showCost } from '../trials/trace-figures';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import StateBadge from '../ui/StateBadge.vue';
import AddedReplies from './AddedReplies.vue';
import CalibrationLabels from './CalibrationLabels.vue';
import DisagreementTable from './DisagreementTable.vue';
import { cost, estimateSchema, pending, useJudges } from './judges';

const MINIMUM = 80;
const session = useSession();
const projectId = ref(session.value?.projects.find((p) => !p.demo)?.id);
const { data: judges, failure, retry, readAgain } = useJudges();
type Judge = NonNullable<typeof judges.value>[number];
const { run, busy, failure: problem } = useAction();
const selected = ref('');
const estimate = ref<z.infer<typeof estimateSchema>>();
const judge = computed(
  () =>
    judges.value?.find((j) => j.modelEntryId === selected.value) ??
    judges.value?.find((j) => j.assigned) ??
    judges.value?.[0],
);
const latest = computed(() => judge.value?.calibrations[0]);
const lastResult = computed(() => judge.value?.calibrations.find((c) => c.figures));
const figures = computed(() => lastResult.value?.figures);
const mayCalibrate = computed(() => holds(session.value, 'model.assign'));
watch(
  () => judge.value?.modelEntryId,
  () => {
    estimate.value = undefined;
  },
);

const showKappa = (value: number | null) => value?.toFixed(2).replace('-', '−') ?? 'unknown';
function stateOf({ eligible, calibrations }: Judge): {
  tone: 'good' | 'bad' | 'neutral';
  sign?: 'waiting' | 'live';
  text: string;
} {
  if (calibrations[0] && pending(calibrations[0].state))
    return { tone: 'neutral', sign: 'live', text: 'Calibrating' };
  const last = calibrations.find((c) => c.figures);
  const agreement = last?.figures ? last.figures.agreement.toFixed(0) + '%, ' : '';
  if (eligible) return { tone: 'good', text: agreement + 'eligible' };
  // The figures of a model that changed since say nothing about the one there now.
  return last?.state === 'ineligible'
    ? { tone: 'bad', text: agreement + 'not eligible' }
    : { tone: 'neutral', sign: 'waiting', text: 'Not calibrated' };
}
function calibrate() {
  return run(async () => {
    if (!judge.value) return;
    const path = '/judges/' + judge.value.modelEntryId + '/calibrations';
    if (estimate.value?.modelEntryId !== judge.value.modelEntryId) {
      estimate.value = await callApi('POST', path + '/estimate', { answer: estimateSchema });
      return;
    }
    await callApi('POST', path, {
      body: { projectId: projectId.value },
      answer: z.object({ id: z.string() }),
    });
    estimate.value = undefined;
    await readAgain();
  });
}
</script>

<template>
  <PageHead title="Judge calibration">
    <template v-if="judge" #state>
      <StateBadge v-if="judge.eligible" tone="good">Eligible as judge</StateBadge>
      <StateBadge v-else tone="neutral" sign="waiting">Not calibrated</StateBadge>
    </template>
    <span v-if="judge" class="muted">
      {{ judge.name
      }}{{
        judge.realModel && judge.realModel !== judge.name ? `, really ${judge.realModel},` : ''
      }}
      compared with human-labelled replies
    </span>
  </PageHead>
  <PageTabs label="Models"
    ><RouterLink to="/models">Models</RouterLink
    ><RouterLink to="/judge-calibration">Judge calibration</RouterLink></PageTabs
  >
  <ErrorNote v-if="failure" what="Judge calibration" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!judges" />
  <div v-if="judges" class="columns">
    <div class="column">
      <AppCard title="Agreement with human labels">
        <AppNote v-if="judge && !judge.eligible && lastResult?.state === 'eligible'" tone="warn"
          >The real model changed from {{ lastResult.realModel ?? 'an unknown one' }} to
          {{ judge.realModel ?? 'an unknown one' }}. Calibrate again.</AppNote
        >
        <AppNote v-if="latest && pending(latest.state)" announce
          >Calibrating, {{ latest.completed }} replies marked.</AppNote
        >
        <ErrorNote v-if="latest?.error">{{ latest.error }}</ErrorNote>
        <div v-if="figures" class="figures">
          <div class="ends">
            <span
              ><b>{{ figures.agreement.toFixed(1) }}%</b>
              <span class="muted">{{ figures.agreed }} of {{ figures.total }} marks</span></span
            >
            <span class="muted"
              >Kappa {{ showKappa(figures.kappa) }} ({{ showKappa(figures.lower) }} to
              {{ showKappa(figures.upper) }})</span
            >
          </div>
          <ShareBar :share="figures.agreement / 100" :mark="MINIMUM / 100" thin />
          <div class="ends muted">
            <span>Minimum {{ MINIMUM }}%</span>
            <span
              >{{ figures.bad_failed }} of {{ figures.bad_total }} known bad replies failed</span
            >
          </div>
        </div>
        <p v-else-if="!latest" class="muted">
          {{ judge ? `${judge.name} has not been calibrated.` : 'No model is approved yet.' }}
        </p>
        <p v-if="lastResult?.costUsd != null" class="muted">
          The calibration cost {{ showCost(lastResult.costUsd) }}.
        </p>
      </AppCard>
      <DisagreementTable v-if="figures" :figures :named="mayCalibrate" />
    </div>
    <div class="column">
      <AppCard title="Eligible judges">
        <p v-if="!judges.length" class="muted">No approved models.</p>
        <DataTable v-else
          ><thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Calibration</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="j in judges" :key="j.modelEntryId">
              <th scope="row">
                <button
                  class="link"
                  :disabled="busy"
                  :aria-pressed="judge?.modelEntryId === j.modelEntryId"
                  @click="selected = j.modelEntryId"
                >
                  {{ j.name }}
                </button>
                <Check
                  v-if="judge?.modelEntryId === j.modelEntryId"
                  :size="13"
                  aria-hidden="true"
                />
              </th>
              <td>
                <StateBadge :tone="stateOf(j).tone" :sign="stateOf(j).sign">{{
                  stateOf(j).text
                }}</StateBadge>
              </td>
            </tr>
          </tbody></DataTable
        >
        <template v-if="judge && mayCalibrate">
          <FormField v-slot="{ field }" label="Project charged for calibration">
            <select v-bind="field" v-model="projectId">
              <option
                v-for="p in session?.projects.filter((p) => !p.demo)"
                :key="p.id"
                :value="p.id"
              >
                {{ p.name }}
              </option>
            </select>
          </FormField>
          <p v-if="estimate">Calibrating {{ judge.name }}: {{ cost(estimate) }}.</p>
          <button
            class="button"
            :class="{ primary: estimate }"
            :disabled="busy || !projectId || judge.calibrations.some((c) => pending(c.state))"
            @click="calibrate"
          >
            {{ estimate ? 'Start calibration' : 'Estimate calibration cost' }}
          </button>
          <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
        </template>
        <p class="muted">
          Requires {{ MINIMUM }}% agreement, with every known bad reply failed. Kappa does not
          decide.
        </p>
      </AppCard>
      <CalibrationLabels v-if="mayCalibrate"
        ><AddedReplies @finished="estimate = undefined"
      /></CalibrationLabels>
    </div>
  </div>
</template>

<style scoped>
.figures {
  display: grid;
  gap: 6px;
}

.figures b {
  margin-right: 4px;
  font-size: 15px;
}

.ends {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 14px;
}

[aria-pressed='true'] {
  color: var(--text);
  font-weight: 600;
}

th svg {
  margin-left: 6px;
  vertical-align: -2px;
}
</style>
