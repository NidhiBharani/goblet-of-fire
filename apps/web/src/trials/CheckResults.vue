<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import StateBadge from '../ui/StateBadge.vue';
import { checkTypeNames } from '../tasks/check-types';
import LongText from './LongText.vue';
import { checkOutcomes } from './trial-results';

defineProps<{ results: TrialAnswer['checkResults'] }>();
</script>

<template>
  <section class="card stack" aria-labelledby="check-results">
    <h2 id="check-results">Check results</h2>
    <ul>
      <li v-for="(check, index) in results" :key="index" class="stack">
        <div class="head">
          <b>{{ check.name }}</b>
          <StateBadge :tone="checkOutcomes[check.outcome].tone">{{
            checkOutcomes[check.outcome].label
          }}</StateBadge>
        </div>
        <p>{{ check.message }}</p>
        <dl class="values">
          <dt>Type</dt>
          <dd>{{ checkTypeNames[check.type] }}</dd>
          <dt>Looked at</dt>
          <dd>{{ check.looked_at }}</dd>
          <dt>Expected</dt>
          <dd class="mono"><LongText :text="check.expected" /></dd>
          <dt>Found</dt>
          <dd v-if="check.found === null" class="muted">Nothing</dd>
          <dd v-else class="mono"><LongText :text="check.found" /></dd>
        </dl>
      </li>
    </ul>
    <p class="muted">The task passes when all checks pass.</p>
  </section>
</template>

<style scoped>
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  gap: 6px;
}

li + li {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
}

.head b {
  font-weight: 500;
  overflow-wrap: anywhere;
}

.values {
  grid-template-columns: 72px minmax(0, 1fr);
}
</style>
