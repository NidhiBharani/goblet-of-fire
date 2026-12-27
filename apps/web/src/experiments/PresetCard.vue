<script setup lang="ts">
import type { Plan, Preset } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { applyPreset, type PresetOffer } from '@goblet/api/presets';
import { computed, ref } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import OptionCards from '../ui/OptionCards.vue';
import { counted } from '../ui/words';

/** Setups for common changes. Pressing one fills in the plan, or says what it misses. */
const props = defineProps<{ review: PlanReview }>();
const plan = defineModel<Plan>('plan', { required: true });

/** The preset pressed last, if it missed something then. */
const refused = ref<Preset>();
const notFilledIn = computed(() =>
  props.review.presets.find(({ preset, configs }) => preset === refused.value && configs === null),
);

function press(preset: Preset): void {
  const offer = props.review.presets.find((one) => one.preset === preset);
  if (!offer) return;
  const again = notFilledIn.value?.preset === offer.preset;
  refused.value = offer.configs === null && !again ? offer.preset : undefined;
  plan.value = applyPreset(plan.value, offer);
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
