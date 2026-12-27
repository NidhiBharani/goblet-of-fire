<script setup lang="ts">
import { Check } from '@lucide/vue';

/** Whether something is allowed or supported, for a cell of a table. The slot can say more than Yes or No. */
defineProps<{ allowed: boolean }>();
</script>

<template>
  <span class="mark" :class="{ muted: !allowed }">
    <Check v-if="allowed" :size="13" :stroke-width="2.2" aria-hidden="true" />
    <span
      ><slot>{{ allowed ? 'Yes' : 'No' }}</slot></span
    >
  </span>
</template>

<style scoped>
.mark {
  display: inline-flex;
  align-items: flex-start;
  gap: 7px;
}

svg {
  flex: none;
  margin-top: 3px;
  color: var(--good);
}
</style>
