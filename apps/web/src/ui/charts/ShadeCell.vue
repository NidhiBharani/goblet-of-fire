<script setup lang="ts">
import { computed } from 'vue';
import { shade } from './shade';

/** A figure of a grid on a tint that is darker the larger it is. The figure itself is the slot. */
const props = defineProps<{
  /** From 0 to 1, or undefined where there is no figure. */
  share: number | undefined;
  colour: string;
  /** One line high, for a long grid. */
  thin?: boolean;
}>();
// Never so dark that the text on it is hard to read.
const background = computed(() =>
  props.share === undefined ? 'var(--quiet)' : shade(props.colour, 0.08 + 0.4 * props.share),
);
</script>

<template>
  <div :class="{ thin }" :style="{ background }"><slot /></div>
</template>

<style scoped>
div {
  min-height: 48px;
  padding: 5px 8px;
  border-radius: 4px;
  line-height: 1.4;
}

.thin {
  min-height: 28px;
}
</style>
