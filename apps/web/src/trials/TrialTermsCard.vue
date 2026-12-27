<script setup lang="ts">
import type { TrialTerms } from '@goblet/api/trial';
import { showCount } from './trace-figures';

defineProps<{ terms: TrialTerms }>();
</script>

<template>
  <section class="card stack" aria-labelledby="terms">
    <h2 id="terms">Trial terms</h2>
    <dl class="values">
      <dt>Time limit</dt>
      <dd>
        {{ showCount(terms.timeLimitMinutes) }}
        {{ terms.timeLimitMinutes === 1 ? 'minute' : 'minutes' }}
      </dd>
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
  </section>
</template>
