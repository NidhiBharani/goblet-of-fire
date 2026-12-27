<script setup lang="ts">
import type { Plan, Preset } from '@goblet/api/plan';
import type { PlanReview } from '@goblet/api/plan-review';
import { applyPreset, type PresetOffer } from '@goblet/api/presets';
import { Check } from '@lucide/vue';
import { computed, ref } from 'vue';
import StateBadge from '../ui/StateBadge.vue';

/** Setups for common changes. Pressing one fills in the plan, or says what it misses. */
const props = defineProps<{ review: PlanReview }>();
const plan = defineModel<Plan>('plan', { required: true });

/** The preset pressed last, if it missed something then. */
const refused = ref<Preset>();
const notFilledIn = computed(() =>
  props.review.presets.find(({ preset, configs }) => preset === refused.value && configs === null),
);

function press(offer: PresetOffer): void {
  const again = notFilledIn.value?.preset === offer.preset;
  refused.value = offer.configs === null && !again ? offer.preset : undefined;
  plan.value = applyPreset(plan.value, offer);
}

const counted = (count: number, noun: string) =>
  `${count === 0 ? 'No' : count.toLocaleString('en')} ${noun}${count === 1 ? '' : 's'}`;

function describe({ variable, mainTaskCount, verdictPossible }: PresetOffer): string {
  const tasks = `${variable}, ${counted(mainTaskCount, 'main task').toLowerCase()}`;
  return verdictPossible ? tasks : `${tasks}, no verdict`;
}

/** The main tasks of the plan, or those it would have with the preset that is not filled in. */
const mainTasks = computed(() => {
  const offer = notFilledIn.value;
  if (!offer) {
    const { mainTaskCount, otherTaskCount } = props.review;
    const verb = mainTaskCount === 1 ? 'decides' : 'decide';
    return `${counted(mainTaskCount, 'main task')} ${verb} the verdict. ${counted(otherTaskCount, 'other task')}.`;
  }
  const { mainTaskCountAfter, otherTaskCountAfter } = offer;
  return `${counted(mainTaskCountAfter, 'main task')} would decide the verdict. ${counted(otherTaskCountAfter, 'other task')}.`;
});
const statements = computed(() =>
  props.review.presets.flatMap(({ chosen, preset, statement }) =>
    statement !== null && (chosen || preset === notFilledIn.value?.preset) ? [statement] : [],
  ),
);
</script>

<template>
  <section class="card stack" aria-labelledby="presets">
    <h2 id="presets">Preset comparison</h2>
    <div class="presets">
      <button
        v-for="offer in review.presets"
        :key="offer.preset"
        type="button"
        :aria-pressed="offer.chosen"
        @click="press(offer)"
      >
        <b><Check v-if="offer.chosen" :size="13" aria-hidden="true" />{{ offer.name }}</b>
        <span class="muted">{{ describe(offer) }}</span>
      </button>
    </div>
    <div class="stack" aria-live="polite">
      <template v-if="notFilledIn">
        <p>
          <StateBadge tone="warn">Not filled in</StateBadge>
          {{ notFilledIn.name }}. The plan is as it was. Set up first:
        </p>
        <ul>
          <li v-for="item in notFilledIn.missing" :key="item">{{ item }}</li>
        </ul>
      </template>
      <p v-for="statement in statements" :key="statement">{{ statement }}</p>
      <p v-if="notFilledIn || plan.presets.length > 0" class="muted">{{ mainTasks }}</p>
    </div>
  </section>
</template>

<style scoped>
.presets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(170px, 100%), 1fr));
  gap: 8px;
}

button {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 48px;
  padding: 5px 12px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}

button:hover:enabled {
  background: var(--bg);
}

button:disabled {
  cursor: default;
}

button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
}

b {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
}

ul {
  margin: 0;
  padding-left: 18px;
}
</style>
