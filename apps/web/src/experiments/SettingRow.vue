<script setup lang="ts">
import FormRow from '../ui/FormRow.vue';
import type { PlanReview } from '@goblet/api/plan-review';
import { nameOfSetting, type SettingName } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import { useMayReset } from './may-reset';
import StateLine from '../ui/StateLine.vue';

/** One setting of an experiment: its name, where its value comes from, its reset and its control. */
const props = defineProps<{
  setting: SettingName;
  review: PlanReview;
  unit?: string | undefined;
  hint?: string | undefined;
  /** The value is itself a default, so where it comes from is not said. */
  bare?: boolean;
}>();
const mayBeReset = useMayReset();
const emit = defineEmits<{ reset: [] }>();

const sourceNames = {
  'platform default': 'Platform default',
  project: 'Project',
  'baseline config': 'Baseline config',
  'this experiment': 'This experiment',
};
const source = computed(() => sourceNames[props.review.settings[props.setting].source]);
const override = computed(() =>
  props.review.overrides.find(({ setting }) => setting === props.setting),
);
const overLimits = computed(() =>
  props.review.overLimits.filter(({ setting }) => setting === props.setting),
);
</script>

<template>
  <FormRow
    :label="nameOfSetting(setting) + (unit ? ', ' + unit : '')"
    :error="overLimits.map((item) => item.text).join(' ')"
  >
    <template #hint
      ><p v-if="bare" class="muted">{{ hint }}</p>
      <p v-else class="muted">
        {{ source
        }}<template v-if="override"
          ><span v-if="review.settings[setting].reset.source === 'project'"> · Changed</span>.
          Default: {{ override.default }}</template
        ><template v-if="hint">. {{ hint }}</template> {{ ' '
        }}<button v-if="override && mayBeReset" class="link" type="button" @click="emit('reset')">
          Reset
        </button>
      </p>
    </template>
    <template #error
      ><p v-for="{ text } in overLimits" :key="text">
        <StateLine tone="bad" state="Over the limit">{{ text }}</StateLine>
      </p>
    </template>
    <template #default="{ labelledBy }"><slot :labelled-by="labelledBy" /></template>
  </FormRow>
</template>
