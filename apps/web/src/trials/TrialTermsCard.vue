<script setup lang="ts">
import type { TrialTerms } from '@goblet/api/trial';
import AppCard from '../ui/AppCard.vue';
import { counted } from '../ui/words';
import { showCount } from './trace-figures';

defineProps<{ terms: TrialTerms }>();
</script>

<template>
  <AppCard title="Trial terms">
    <dl class="values">
      <dt>Time limit</dt>
      <dd>{{ counted(terms.timeLimitMinutes, 'minute') }}</dd>
      <template v-if="terms.stepBudget">
        <dt>Step budget</dt>
        <dd>{{ counted(terms.stepBudget, 'step') }}</dd>
      </template>
      <template v-if="terms.tokenBudget">
        <dt>Token budget</dt>
        <dd>{{ counted(terms.tokenBudget, 'token') }}</dd>
      </template>
      <dt>Processors</dt>
      <dd>{{ showCount(terms.processors) }}</dd>
      <dt>Memory</dt>
      <dd>{{ showCount(terms.memoryGb) }} GB</dd>
      <dt>Disk</dt>
      <dd>{{ showCount(terms.diskGb) }} GB</dd>
      <dt>Retries after platform faults</dt>
      <dd>{{ terms.platformFaultRetries }}</dd>
      <template v-if="terms.addresses">
        <dt>Outside addresses</dt>
        <dd>{{ terms.addresses.join(', ') || 'Off' }}</dd>
      </template>
    </dl>
  </AppCard>
</template>
