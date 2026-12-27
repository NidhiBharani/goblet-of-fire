<script setup lang="ts">
import { LockKeyhole } from '@lucide/vue';
import { useId } from 'vue';
defineProps<{ reason: string }>();
const id = useId();
</script>
<template>
  <div class="locked" role="group" aria-disabled="true" :aria-describedby="id">
    <fieldset disabled><slot /></fieldset>
    <span :id="id" class="muted"><LockKeyhole :size="13" aria-hidden="true" /> {{ reason }}</span>
  </div>
</template>
<style scoped>
.locked,
span {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
</style>
