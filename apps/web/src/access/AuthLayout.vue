<script setup lang="ts">
import BrandMark from '../BrandMark.vue';
</script>

<template>
  <div class="layout">
    <div class="column">
      <div class="brand"><BrandMark /><b>Goblet of Fire</b></div>
      <main class="card"><slot /></main>
      <slot name="after" />
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  justify-content: center;
  min-height: 100vh;
  padding: 32px 16px;
}

.column {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  max-width: 440px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 40px;
}

.brand b {
  font-size: 15px;
  font-weight: 600;
}
</style>
