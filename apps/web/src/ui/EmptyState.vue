<script setup lang="ts">
defineProps<{ title: string }>();
</script>
<template>
  <section class="card stack">
    <h2>{{ title }}</h2>
    <p v-if="$slots.default" class="muted"><slot /></p>
  </section>
</template>
