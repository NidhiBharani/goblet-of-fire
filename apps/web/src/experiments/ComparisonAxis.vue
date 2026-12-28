<script setup lang="ts">
import { configPartNames } from '@goblet/api/config-difference';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { midSentence } from '../ui/words';
import BaselineDifference from './BaselineDifference.vue';
defineProps<{ comparison: PlannedComparison }>();
</script>
<template>
  <dl class="values">
    <dt>Axis compared</dt>
    <dd><BaselineDifference :comparison="comparison" /></dd>
    <dt>Held constant</dt>
    <dd>
      {{
        comparison.heldConstant
          .map((part) => (part === 'harnessVersion' ? 'Harness build' : configPartNames[part]))
          .map((name, index) => (index === 0 ? name : midSentence(name)))
          .join(', ') || 'Nothing'
      }}
    </dd>
  </dl>
</template>

<style scoped>
.values {
  --label-width: 130px;
}
</style>
