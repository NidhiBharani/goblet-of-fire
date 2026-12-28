<script setup lang="ts">
import type { Plan, Preset } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { type PresetOffer } from '@goblet/api/presets';
import { computed, ref } from 'vue';
import { matrixPreset } from './matrix-presets';
import { useMatrixLibrary, submitMatrix } from './matrix';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import OptionCards from '../ui/OptionCards.vue';
import { counted } from '../ui/words';

/** Setups for common changes. Pressing one fills in the plan, or says what it misses. */
const props = defineProps<{
  projectId: string;
  experimentId: string;
  review: PlanReview;
  builds: { id: string }[];
  refresh: (offer: PresetOffer) => Promise<void>;
}>();
const { library } = useMatrixLibrary(props.projectId);
const { busy, run, failure } = useAction();
const plan = defineModel<Plan>('plan', { required: true });

/** The preset pressed last, if it missed something then. */
const notFilledIn = ref<PresetOffer>();
function press(preset: Preset) {
  const offer = props.review.presets.find((o) => o.preset === preset);
  const choices = library.value;
  if (!offer || !choices) return;
  const again = notFilledIn.value?.preset === preset;
  notFilledIn.value = undefined;
  if (again) return;
  if (!offer.presets.length) {
    plan.value.presets = [];
    return;
  }
  const refuse = (reason: string) => {
    notFilledIn.value = { ...offer, missing: [reason] };
  };
  const request = matrixPreset(plan.value, offer, choices, props.builds);
  if (typeof request === 'string') {
    refuse(request);
    return;
  }
  return run(async () => {
    const { matrix } = await submitMatrix(props.projectId, props.experimentId, request);
    const cells = matrix.cells.filter(
      (c) =>
        c.selection.modelConfigVersionId === request.modelConfigVersionIds[0] ||
        c.selection.harnessConfigVersionId === request.harnessConfigVersionIds[0],
    );
    const unavailable = cells.find((c) => c.reason);
    if (unavailable?.reason) {
      refuse(unavailable.reason);
      return;
    }
    if (cells.some((c) => c.equivalentTo)) {
      refuse('These choices have the same effective settings.');
      return;
    }
    await submitMatrix(
      props.projectId,
      props.experimentId,
      { ...request, selected: cells.map((c) => c.key) },
      true,
    );
    await props.refresh(offer);
  });
}

const some = (count: number, noun: string) => (count === 0 ? `No ${noun}s` : counted(count, noun));

function describe({ variable, mainTaskCount, verdictPossible }: PresetOffer): string {
  const tasks = `${variable}, ${some(mainTaskCount, 'main task').toLowerCase()}`;
  return verdictPossible ? tasks : `${tasks}, no verdict`;
}

/** The main tasks of the plan, or those it would have with the preset that is not filled in. */
const mainTasks = computed(() => {
  const offer = notFilledIn.value;
  if (!offer) {
    const { mainTaskCount, otherTaskCount } = props.review;
    const verb = mainTaskCount === 1 ? 'decides' : 'decide';
    return `${some(mainTaskCount, 'main task')} ${verb} the verdict. ${some(otherTaskCount, 'other task')}.`;
  }
  const { mainTaskCountAfter, otherTaskCountAfter } = offer;
  return `${some(mainTaskCountAfter, 'main task')} would decide the verdict. ${some(otherTaskCountAfter, 'other task')}.`;
});
const statements = computed(() =>
  props.review.presets.flatMap(({ chosen, preset, statement }) =>
    statement !== null && (chosen || preset === notFilledIn.value?.preset) ? [statement] : [],
  ),
);
</script>

<template>
  <AppCard title="Preset comparison">
    <OptionCards
      label="Presets"
      :disabled="busy || !library"
      :options="
        review.presets.map((offer) => ({
          value: offer.preset,
          name: offer.name,
          text: describe(offer),
          pressed: offer.chosen,
        }))
      "
      @choose="press"
    />
    <p class="muted">
      A preset saves the matching combinations in place of the current ones. Save the draft to keep
      the task choices.
    </p>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <!-- Always there, so that what a preset does is read out when it appears. -->
    <div class="outcome" aria-live="polite">
      <AppNote v-if="notFilledIn" tone="warn">
        <p>
          <b>Not filled in: {{ notFilledIn.name }}.</b> The plan is as it was. Set up first:
        </p>
        <ul>
          <li v-for="item in notFilledIn.missing" :key="item">{{ item }}</li>
        </ul>
      </AppNote>
      <AppNote v-for="statement in statements" :key="statement">{{ statement }}</AppNote>
      <p v-if="notFilledIn || plan.presets.length > 0" class="muted">{{ mainTasks }}</p>
    </div>
  </AppCard>
</template>

<style scoped>
.outcome {
  display: grid;
  gap: 10px;
}

.outcome:empty {
  display: none;
}

ul {
  margin: 0;
  padding-left: 18px;
}
</style>
