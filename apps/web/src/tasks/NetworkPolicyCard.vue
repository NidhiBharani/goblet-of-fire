<script setup lang="ts">
import { networkPolicyNames, type NetworkPolicy } from '@goblet/api/task';

defineProps<{ policy: NetworkPolicy; allowedDomains: string[] }>();
</script>

<template>
  <section class="card stack" aria-labelledby="network">
    <h2 id="network">Network policy</h2>
    <dl class="values">
      <dt>Policy</dt>
      <dd>{{ networkPolicyNames[policy] }}</dd>
      <template v-if="policy === 'limited'">
        <dt>Allowed domains</dt>
        <dd v-for="domain in allowedDomains" :key="domain" class="domain">{{ domain }}</dd>
      </template>
    </dl>
    <slot />
  </section>
</template>

<style scoped>
.domain {
  grid-column: 2;
}
</style>
