<script setup lang="ts">
import FormRow from '../ui/FormRow.vue';
import type { PlanReview } from '@goblet/api/plan-review';
import { nameOfSetting, type SettingName } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import StateBadge from '../ui/StateBadge.vue';

/** One setting of an experiment: its name, where its value comes from, its reset and its control. */
const props = defineProps<{
  setting: SettingName;
  review: PlanReview;
  unit?: string | undefined;
  hint?: string;
}>();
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
      ><p class="muted">
        {{ source
        }}<template v-if="override"
          ><span v-if="review.settings[setting].reset.source === 'project'"> · Changed</span>.
          Default: {{ override.default }}</template
        >
        <button v-if="override" class="reset" type="button" @click="emit('reset')">Reset</button>
      </p>
      <p v-if="hint" class="muted">{{ hint }}</p>
    </template>
    <template #error
      ><p v-for="{ text } in overLimits" :key="text">
        <StateBadge tone="bad">Over the limit</StateBadge> {{ text }}
      </p>
    </template>
    <template #default="{ labelledBy }"><slot :labelled-by="labelledBy" /></template>
  </FormRow>
</template>
<style scoped>
.reset {
  margin-left: 4px;
  padding: 0;
  border: 0;
  color: var(--accent);
  background: none;
  font-weight: 500;
  cursor: pointer;
}

.reset:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.reset:disabled {
  color: var(--muted);
  text-decoration: none;
  cursor: default;
}

@media (max-width: 860px) {
  .reset {
    min-height: 44px;
    padding: 0 8px;
  }
}
</style>
