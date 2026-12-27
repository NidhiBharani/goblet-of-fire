<script setup lang="ts">
import AppNote from './AppNote.vue';
</script>

<template>
  <AppNote tone="bad" announce
    ><slot /><template v-if="$slots.actions" #actions><slot name="actions" /></template
  ></AppNote>
</template>
