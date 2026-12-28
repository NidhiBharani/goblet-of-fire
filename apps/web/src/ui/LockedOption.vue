<script setup lang="ts">
import { LockKeyhole } from '@lucide/vue';
import { useId } from 'vue';
defineProps<{
  reason: string;
  /** The control takes the whole width, with the reason under it. */
  wide?: boolean;
}>();
const id = useId();
</script>
<template>
  <div class="locked" :class="{ wide }" role="group" aria-disabled="true" :aria-describedby="id">
    <fieldset disabled><slot /></fieldset>
    <span :id="id" class="muted"
      ><LockKeyhole :size="13" aria-hidden="true" /> <span>{{ reason }}</span></span
    >
  </div>
</template>
<style scoped>
.locked {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: center;
}
.muted {
  display: flex;
  gap: 6px;
}
svg {
  flex: none;
  margin-top: 3px;
}
.wide > * {
  width: 100%;
}
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
</style>
