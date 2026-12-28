<script setup lang="ts">
import { madeExperimentSchema, repeatPreviewSchema } from '@goblet/api/experiment';
import { ChevronRight } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import CostEstimate from './CostEstimate.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const router = useRouter();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const {
  data: preview,
  failure,
  readAgain,
  retry,
} = useAnswer(() => address() + '/repeat-preview', repeatPreviewSchema);
const accepted = ref(false);
const busy = ref(false);
const refusal = ref<string>();
watch(
  () => preview.value?.changes,
  () => {
    accepted.value = false;
  },
  { flush: 'sync' },
);
/** What has to be as it was, by its kind. Configs can share a build or a model, which is told once. */
const parts = computed(() => {
  const kinds = new Map<string, Map<string, boolean>>();
  for (const { part, name, matched } of preview.value?.checks ?? []) {
    const names = kinds.get(part) ?? new Map<string, boolean>();
    names.set(name, matched && names.get(name) !== false);
    kinds.set(part, names);
  }
  return [...kinds].map(([part, names]) => {
    const items = [...names].map(([name, matched]) => ({ name, matched }));
    return { part, items, missing: items.filter(({ matched }) => !matched).length };
  });
});
const blockers = computed(() => [...new Set(preview.value?.blockers)]);

async function repeat() {
  if (!preview.value || busy.value) return;
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id } = await callApi('POST', address() + '/repeats', {
      body: { acceptedChanges: accepted.value ? preview.value.changes : [] },
      answer: madeExperimentSchema,
      limitMs: 60000,
    });
    await router.push({
      name: 'experiment-run',
      params: { projectId: props.projectId, experimentId: id },
    });
  } catch (error) {
    refusal.value = reasonOf(error);
    accepted.value = false;
    await readAgain();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!preview" />
  <template v-else>
    <p class="muted">
      The locked plan runs again with a new seed. Confirming starts a new experiment.
    </p>
    <AppNote v-for="warning in preview.warnings" :key="warning" tone="warn">{{ warning }}</AppNote>
    <div class="rows">
      <details v-for="{ part, items, missing } in parts" :key="part" :open="missing > 0">
        <summary>
          <ChevronRight :size="14" aria-hidden="true" />
          <b>{{ part }}</b>
          <span class="muted">{{ items.length }}</span>
          <StateBadge :tone="missing === 0 ? 'good' : 'warn'">{{
            missing === 0 ? 'Match' : 'Not matched'
          }}</StateBadge>
        </summary>
        <ul>
          <li v-for="{ name, matched } in items" :key="name">
            {{ name }}<b v-if="!matched && missing < items.length"> · not matched</b>
          </li>
        </ul>
      </details>
    </div>
    <CostEstimate class="estimate" :plan="preview.plan" :estimate="preview.estimate" />
    <template v-if="preview.changes.length">
      <h3>Changes from this run</h3>
      <ul>
        <li v-for="change in preview.changes" :key="change">{{ change }}</li>
      </ul>
    </template>
    <ErrorNote v-if="blockers.length">
      <p v-for="blocker in blockers" :key="blocker">{{ blocker }}</p>
    </ErrorNote>
    <template v-else>
      <label v-if="preview.changes.length" class="accept"
        ><input v-model="accepted" type="checkbox" :disabled="busy" /> Accept the listed
        changes</label
      >
      <ErrorNote v-if="refusal">{{ refusal }}</ErrorNote>
      <button
        type="button"
        class="button primary"
        :disabled="busy || (preview.changes.length > 0 && !accepted)"
        @click="repeat"
      >
        Confirm and run again
      </button>
    </template>
  </template>
</template>
<style scoped>
summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  list-style: none;
}

summary::-webkit-details-marker {
  display: none;
}

summary > :last-child {
  margin-left: auto;
}

details[open] > summary > svg {
  rotate: 90deg;
}

ul {
  max-height: 260px;
  margin: 0;
  padding-left: 16px;
  overflow: auto;
  overflow-wrap: anywhere;
}

details > ul {
  margin-top: 4px;
  padding-left: 22px;
  list-style: none;
}

h3 {
  color: var(--muted);
  font-weight: 500;
}

/* The estimate is a part of this card, not a card in it. */
.estimate {
  padding: 0;
  border: 0;
}

.accept {
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (max-width: 860px) {
  .rows > details {
    padding: 0;
  }

  summary,
  .accept {
    min-height: 44px;
  }
}
</style>
