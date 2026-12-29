<script setup lang="ts">
import TableDetails from '../ui/TableDetails.vue';
import type { Plan } from '@goblet/api/plan';
import { validitySchema } from '@goblet/api/validity';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted } from '../ui/words';
import { labelPlan } from './plan-labels';
import { checkedNames, matchWords, settingRows } from './settings-applied-words';

/** The settings each config asked for, beside those its trials recorded. */
const props = defineProps<{ projectId: string; experimentId: string; plan: Plan }>();

const READ_AGAIN_MS = 10_000;
const {
  data: validity,
  failure,
  retry,
} = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}/validity`,
  validitySchema,
  (answer) => (answer?.settings === null ? READ_AGAIN_MS : false),
);
const settings = computed(() => validity.value?.settings);
const labels = computed(() => labelPlan(props.plan));
const picked = ref<string>();
/** Until one is picked, a config with a difference, or else the first that is compared. */
const chosen = computed({
  get: () => {
    const configs = settings.value?.configs ?? [];
    const config =
      configs.find(({ configVersionId }) => configVersionId === picked.value) ??
      configs.find(({ differing }) => differing.length) ??
      configs.find(({ configVersionId }) => configVersionId !== props.plan.baselineId) ??
      configs[0];
    return config?.configVersionId;
  },
  set: (id) => {
    picked.value = id;
  },
});
const config = computed(() =>
  settings.value?.configs.find(({ configVersionId }) => configVersionId === chosen.value),
);
</script>

<template>
  <AppCard title="Settings applied">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!validity" />
    <p v-else-if="!settings" class="muted">Shown once every trial has ended.</p>
    <p v-else-if="!config" class="muted">No trial ended with a result.</p>
    <template v-if="settings && config">
      <FormField v-slot="{ field }" label="Config, requested against recorded">
        <select v-bind="field" v-model="chosen">
          <option
            v-for="{ configVersionId, differing } in settings.configs"
            :key="configVersionId"
            :value="configVersionId"
          >
            {{ labels.name(configVersionId)
            }}{{
              differing.length ? `, ${counted(differing.length, 'trial')} with a difference` : ''
            }}
          </option>
        </select>
      </FormField>
      <DataTable class="settings">
        <thead>
          <tr>
            <th scope="col">Setting</th>
            <th scope="col">Requested</th>
            <th scope="col">Sent or enforced</th>
            <th scope="col">Reading</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in settingRows(config)" :key="row.name">
            <th scope="row">{{ row.name }}</th>
            <td>{{ row.requested }}</td>
            <td>
              <TableDetails
                :fold="row.found.length > 2"
                :summary="counted(row.found.length, 'value')"
                ><p v-for="value in row.found" :key="value">{{ value }}</p></TableDetails
              >
            </td>
            <td class="reading">
              <StateBadge :tone="row.tone">{{ row.reading }}</StateBadge>
            </td>
          </tr>
        </tbody>
      </DataTable>
      <DataTable v-if="config.differing.length" :min-width="420" :max-rows="5">
        <thead>
          <tr>
            <th scope="col">Trial with a difference</th>
            <th scope="col">Setting</th>
            <th scope="col">Score</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="trial in config.differing" :key="trial.trialId">
            <th scope="row">
              <RouterLink
                class="name"
                :to="{ name: 'trial', params: { projectId, trialId: trial.trialId } }"
                >{{ trial.taskName }}, trial {{ trial.index }}</RouterLink
              >
            </th>
            <td>{{ trial.settings.map((setting) => checkedNames[setting]).join(', ') }}</td>
            <td>{{ trial.scored ? 'Scored' : 'Not scored' }}</td>
          </tr>
        </tbody>
      </DataTable>
      <p class="muted">{{ matchWords(settings) }}</p>
    </template>
  </AppCard>
</template>

<style scoped>
/* A reading is one short phrase, so it stays on its line where there is room. */
@media (min-width: 861px) {
  .reading {
    white-space: nowrap;
  }
}

/* Four columns fit a phone when they stand closer. */
@media (max-width: 860px) {
  .settings :is(th, td) + :is(th, td) {
    padding-left: 8px;
  }

  .settings :is(th, td) {
    padding-right: 0;
  }
}
</style>
