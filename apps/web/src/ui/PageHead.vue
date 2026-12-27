<script setup lang="ts">
defineProps<{ title: string }>();
</script>
<template>
  <header class="page-head">
    <div class="about">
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

<style scoped>
/* A long line of context goes under the title before the actions leave its side. */
.about {
  flex: 1 1 240px;
  min-width: 0;
}
</style>
