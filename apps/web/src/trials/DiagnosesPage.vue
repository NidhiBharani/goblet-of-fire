<script setup lang="ts">
import { oracleFailureSchema, oracleFailuresSchema } from '@goblet/api/trial';
import { parseTraceEvent } from '@goblet/contracts';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { counted, inWords } from '../ui/words';
import AssessmentDetails from './AssessmentDetails.vue';
import { categoryNames } from './categories';
import DiagnosisCard from './DiagnosisCard.vue';
import LongText from './LongText.vue';
import ResultBadge from './ResultBadge.vue';
import TrialTimeline from './TrialTimeline.vue';

const props = defineProps<{ projectId: string; trialId?: string }>();
const session = useSession();
const route = useRoute();
const root = computed(() => '/projects/' + props.projectId);
const offset = computed(() => {
  const value = Number(route.query.offset);
  return Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : 0;
});
const list = (start: number) => ({
  path: root.value + '/diagnoses',
  query: start ? { offset: String(start) } : {},
});
const {
  data: page,
  failure,
  retry,
} = useAnswer(
  () =>
    props.trialId ? undefined : root.value + '/oracle-failures?offset=' + String(offset.value),
  oracleFailuresSchema,
);
const {
  data: trial,
  failure: detailFailure,
  retry: retryDetail,
  readAgain,
} = useAnswer(
  () => (props.trialId ? root.value + '/trials/' + props.trialId + '/oracle-failure' : undefined),
  oracleFailureSchema,
);
const attempts = computed(() =>
  trial.value?.attempts.map((a) => ({
    ...a,
    trace: a.trace.map((event) => parseTraceEvent(event)),
  })),
);
</script>

<template>
  <template v-if="!trialId">
    <PageHead title="Diagnoses" />
    <ErrorNote v-if="failure" what="Failed trials" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!page" />
    <EmptyState v-else-if="!page.total" title="No failed trials">
      Trials appear here when they fail.
    </EmptyState>
    <AppCard v-else title="Failed trials">
      <template #aside>{{ counted(page.total, 'trial') }}</template>
      <p class="muted">Includes failures excluded by a task or platform diagnosis.</p>
      <DataTable :min-width="640">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Config</th>
            <th scope="col">Result</th>
            <th scope="col">Cause</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in page.failures" :key="row.trialId">
            <th scope="row">
              <RouterLink
                class="name"
                :to="{ path: list(offset).path + '/' + row.trialId, query: list(offset).query }"
              >
                {{ row.taskName }}
              </RouterLink>
              <div class="muted mono">{{ row.trialId.slice(-8) }}</div>
            </th>
            <td>{{ row.configName }}</td>
            <td><ResultBadge :result="row.result" :state="row.state" /></td>
            <td>{{ row.diagnosis ? inWords(row.diagnosis.cause) : 'No diagnosis yet' }}</td>
            <td>{{ row.diagnosis ? inWords(row.diagnosis.source) : '—' }}</td>
          </tr>
        </tbody>
      </DataTable>
      <nav v-if="offset || page.total > page.limit" class="toolbar" aria-label="Failed trials">
        <RouterLink v-if="offset" class="button" :to="list(Math.max(0, offset - page.limit))"
          >Previous</RouterLink
        >
        <RouterLink
          v-if="offset + page.limit < page.total"
          class="button"
          :to="list(offset + page.limit)"
          >Next</RouterLink
        >
      </nav>
    </AppCard>
  </template>
  <template v-else>
    <PageHead :title="trial?.taskName ?? 'Failed trial'">
      <template #breadcrumb>
        <RouterLink class="link" :to="list(offset)">Diagnoses</RouterLink>
      </template>
      <template v-if="trial" #state>
        <ResultBadge :result="trial.result" :state="trial.state" />
      </template>
      <span v-if="trial" class="muted">{{ trial.configName }}</span>
      <template v-if="holds(session, 'experiment.view', projectId)" #actions>
        <RouterLink class="button" :to="root + '/trials/' + trialId">Full trial</RouterLink>
      </template>
    </PageHead>
    <ErrorNote v-if="detailFailure" what="Failed trial" :retry="retryDetail">{{
      detailFailure
    }}</ErrorNote>
    <LoadingState v-else-if="!trial" />
    <template v-else>
      <div class="columns even">
        <div class="column">
          <AppCard title="Grader results">
            <p v-if="trial.category">{{ categoryNames[trial.category] }}</p>
            <p v-if="trial.grading.reason">{{ trial.grading.reason }}</p>
            <p v-if="trial.grading.score !== null">
              Score {{ trial.grading.score }} of 100. Pass mark {{ trial.grading.passMark }}.
            </p>
            <AssessmentDetails :grading="trial.grading" />
          </AppCard>
        </div>
        <div class="column">
          <DiagnosisCard
            :key="trialId"
            :trial="{ id: trialId, result: trial.result, diagnoses: trial.diagnoses }"
            :project-id
            :snapshot="false"
            @saved="readAgain"
          />
        </div>
      </div>
      <p class="muted">
        This trace omits system instructions, reasoning, memory contents and tool inputs and
        outputs.
      </p>
      <template v-for="attempt in attempts" :key="trialId + '-' + String(attempt.number)">
        <AppCard :title="'Attempt ' + String(attempt.number)">
          <template #aside><ResultBadge :result="attempt.ending" :state="trial.state" /></template>
          <p v-if="attempt.reason">{{ attempt.reason }}</p>
          <LongText v-if="attempt.finalAnswer" :text="attempt.finalAnswer" />
        </AppCard>
        <TrialTimeline
          :trace="attempt.trace"
          :cut-off-after="attempt.cutOffAfter"
          :attempt-ended="true"
        />
      </template>
    </template>
  </template>
</template>
