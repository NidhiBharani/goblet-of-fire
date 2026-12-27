<script setup lang="ts">
import { computed } from 'vue';
import { wordChanges } from './word-changes';

/**
 * A text with the words that another version of it does not have marked: added words in the new
 * text, words that are gone in the `old` one. An old text of which nothing is left is not marked.
 */
const props = defineProps<{ text: string; other: string; old?: boolean }>();
const pieces = computed(() => {
  const all = wordChanges(props.text, props.other);
  return props.old && all.every((p) => p.changed) ? [{ text: props.text, changed: false }] : all;
});
</script>

<template>
  <template v-for="(piece, i) in pieces" :key="i"
    ><component :is="old ? 'del' : 'ins'" v-if="piece.changed">{{ piece.text }}</component
    ><template v-else>{{ piece.text }}</template></template
  >
</template>

<style scoped>
ins {
  font-weight: 600;
  text-decoration: none;
}

del {
  text-decoration-color: var(--bad-solid);
}
</style>
