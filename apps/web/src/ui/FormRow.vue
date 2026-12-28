<script setup lang="ts">
import { useId } from 'vue';
defineProps<{ label: string; error?: string | undefined }>();
const id = useId();
</script>
<template>
  <div
    class="setting"
    role="group"
    :aria-labelledby="id"
    :aria-describedby="error ? id + '-error' : undefined"
  >
    <div class="about">
      <b :id="id">{{ label }}</b>
      <slot name="hint" />
      <div v-if="error" :id="id + '-error'" class="error">
        <slot name="error">{{ error }}</slot>
      </div>
    </div>
    <slot :labelled-by="id" />
  </div>
</template>
<style scoped>
.error {
  color: var(--bad);
}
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
</style>
