<script setup lang="ts">
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';

defineProps<{ reason: string }>();

function tryAgain(): void {
  window.location.reload();
}
</script>

<template>
  <AuthLayout>
    <div class="stack">
      <h1>Platform not available</h1>
      <ErrorNote>{{ reason }}</ErrorNote>
      <button class="button" type="button" @click="tryAgain">Try again</button>
    </div>
  </AuthLayout>
</template>
