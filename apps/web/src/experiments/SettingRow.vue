<script setup lang="ts">
import type { PlanReview } from '@goblet/api/plan-review';
import { nameOfSetting, type SettingName } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import StateBadge from '../StateBadge.vue';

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
  <div class="setting" role="group" :aria-labelledby="`${setting}-name`">
    <div class="about">
      <b :id="`${setting}-name`">{{ nameOfSetting(setting) }}{{ unit ? `, ${unit}` : '' }}</b>
      <p class="muted">
        {{ source }}<template v-if="override">. Default: {{ override.default }}</template>
        <button v-if="override" class="reset" type="button" @click="emit('reset')">Reset</button>
      </p>
      <p v-if="hint" class="muted">{{ hint }}</p>
      <p v-for="{ text } in overLimits" :key="text">
        <StateBadge tone="bad">Over the limit</StateBadge> {{ text }}
      </p>
    </div>
    <slot :labelled-by="`${setting}-name`" />
  </div>
</template>

<style scoped>
.setting {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 16px;
  min-height: 52px;
  padding: 8px 0;
}

.setting + .setting {
  border-top: 1px solid var(--border);
}

.about {
  flex: 1 1 170px;
  min-width: 0;
}

b {
  font-weight: 600;
}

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
