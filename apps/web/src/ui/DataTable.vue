<script setup lang="ts">
defineProps<{ minWidth?: number; fixed?: boolean }>();
</script>
<template>
  <div class="scroll">
    <table
      :style="{
        minWidth: minWidth ? String(minWidth) + 'px' : undefined,
        tableLayout: fixed ? 'fixed' : undefined,
      }"
    >
      <slot />
    </table>
  </div>
</template>
