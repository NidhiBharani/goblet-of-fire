<script setup lang="ts">
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';

const props = defineProps<{
  reason: string;
  /** The page that was asked for, where it is not the one in the address. */
  path?: string;
}>();

function tryAgain(): void {
  const { pathname, search } = window.location;
  if (props.path && props.path !== pathname + search) window.location.assign(props.path);
  else window.location.reload();
}
</script>

<template>
  <AuthLayout>
    <div class="stack">
      <h1>{{ path ? 'Page' : 'Platform' }} not available</h1>
      <ErrorNote>{{ reason }}</ErrorNote>
      <button class="button" type="button" @click="tryAgain">Try again</button>
    </div>
  </AuthLayout>
</template>
