<script setup lang="ts">
import AddedReplies from './AddedReplies.vue';
import AppCard from '../ui/AppCard.vue';
import { ref, computed, watch } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import EmptyState from '../ui/EmptyState.vue';
import StateBadge from '../ui/StateBadge.vue';
import LoadingState from '../ui/LoadingState.vue';
import { useJudges, estimateSchema, cost, pending } from './judges';
import CalibrationLabels from './CalibrationLabels.vue';
const session = useSession();
const projectId = ref(session.value?.projects[0]?.id);
const { data: judges, failure, readAgain } = useJudges();
const { run, busy, failure: problem } = useAction();
const selected = ref(''),
  estimate = ref<z.infer<typeof estimateSchema>>();
const judge = computed(
  () =>
    judges.value?.find((j) => j.modelEntryId === selected.value) ??
    judges.value?.find((j) => j.assigned) ??
    judges.value?.[0],
);
const latest = computed(() => judge.value?.calibrations[0]);
const lastResult = computed(() => judge.value?.calibrations.find((c) => c.figures));
const figures = computed(() => lastResult.value?.figures);
watch(
  () => judge.value?.modelEntryId,
  () => {
    estimate.value = undefined;
  },
);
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
  <PageHead title="Judge calibration"
    ><template v-if="judge"
      ><StateBadge :tone="judge.eligible ? 'good' : 'neutral'">{{
        judge.eligible ? 'Eligible as judge' : 'Not calibrated'
      }}</StateBadge
      >{{ judge.name }} · {{ judge.realModel ?? 'Real model unknown' }}</template
    ></PageHead
  >
  <PageTabs label="Models"
    ><RouterLink to="/models">Models</RouterLink
    ><RouterLink to="/judge-calibration">Judge calibration</RouterLink></PageTabs
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote><LoadingState v-else-if="!judges" />
  <div class="columns">
    <div class="column">
      <AppCard title="Agreement with human labels">
        <p>
          Requires at least 80% agreement and every known bad reply must fail. Kappa does not decide
          eligibility.
        </p>
        <ErrorNote v-if="!judge?.eligible && lastResult?.state === 'eligible'"
          >The real model changed from {{ lastResult.realModel }} to {{ judge?.realModel }}.
          Calibrate again.</ErrorNote
        >
        <p v-if="latest">
          {{ latest.state }} · {{ latest.completed }} replies marked ·
          {{ latest.costUsd === null ? 'Cost unknown' : '$' + latest.costUsd }}
        </p>
        <ErrorNote v-if="latest?.error">{{ latest.error }}</ErrorNote>
        <dl v-if="figures" class="values">
          <dt>Agreement</dt>
          <dd>
            {{ figures.agreement.toFixed(1) }}% · {{ figures.agreed }} of {{ figures.total }} marks
          </dd>
          <dt>Kappa</dt>
          <dd>
            {{ figures.kappa?.toFixed(2) ?? 'Undefined' }} ({{
              figures.lower?.toFixed(2) ?? '—'
            }}
            to {{ figures.upper?.toFixed(2) ?? '—' }})
          </dd>
          <dt>Known bad replies</dt>
          <dd>{{ figures.bad_failed }} of {{ figures.bad_total }} failed</dd>
        </dl>
      </AppCard>
      <AppCard v-if="figures">
        <h2>Disagreements · {{ figures.disagreements.length }}</h2>
        <DataTable
          ><thead>
            <tr>
              <th>Reply, criterion</th>
              <th>Human</th>
              <th>Judge</th>
              <th>Human note</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in figures.disagreements" :key="d.number + '-' + d.id">
              <td>Reply {{ d.number }}, criterion {{ d.id }}</td>
              <td>{{ d.human ? 'Met' : 'Not met' }}</td>
              <td>{{ d.judge ? 'Met' : 'Not met' }}</td>
              <td>{{ d.note }}</td>
            </tr>
          </tbody></DataTable
        >
        <p>
          The judge was more lenient in {{ figures.lenient }} and stricter in {{ figures.strict }}.
        </p>
      </AppCard>
    </div>
    <div class="column">
      <AppCard title="Eligible judges">
        <EmptyState v-if="judges && !judges.length" title="No approved models" />
        <DataTable v-else
          ><thead>
            <tr>
              <th>Model</th>
              <th>Calibration</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="j in judges" :key="j.modelEntryId">
              <td>
                <button
                  class="button"
                  :disabled="busy"
                  :aria-pressed="judge?.modelEntryId === j.modelEntryId"
                  @click="selected = j.modelEntryId"
                >
                  {{ j.name }}
                </button>
              </td>
              <td>
                {{ j.eligible ? 'Eligible' : 'Not calibrated' }} ·
                {{ j.calibrations[0]?.state ?? 'Not run' }}
              </td>
            </tr>
          </tbody></DataTable
        >
        <template v-if="judge && holds(session, 'model.assign')">
          <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
          <label for="calibration-project">Project charged for calibration</label>
          <select id="calibration-project" v-model="projectId">
            <option v-for="p in session?.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <p v-if="estimate">Estimated · {{ cost(estimate) }}</p>
          <button
            class="button primary"
            :disabled="busy || !projectId || judge.calibrations.some((c) => pending(c.state))"
            @click="calibrate"
          >
            {{ estimate ? 'Start calibration' : 'Estimate calibration cost' }}
          </button>
        </template>
      </AppCard>
      <CalibrationLabels v-if="holds(session, 'model.assign')" />
      <AddedReplies v-if="holds(session, 'model.assign')" @finished="estimate = undefined" />
    </div>
  </div>
</template>
