<script setup lang="ts">
defineProps<{ title: string }>();
</script>
<template>
  <header class="page-head">
    <div>
      <p v-if="$slots.breadcrumb" class="crumb"><slot name="breadcrumb" /></p>
      <div class="page-title">
        <h1>{{ title }}</h1>
        <slot name="state" />
        <slot />
      </div>
    </div>
    <slot name="actions" />
  </header>
</template>
