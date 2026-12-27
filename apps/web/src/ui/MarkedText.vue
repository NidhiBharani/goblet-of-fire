<script setup lang="ts">
import { computed } from 'vue';

/** A text with the words that something here is about marked in it. */
const props = defineProps<{ text: string; words: string[] }>();
const pieces = computed(() => {
  let left = [{ text: props.text, marked: false }];
  for (const words of props.words.filter((w) => w.trim()))
    left = left.flatMap((piece) => {
      const at = piece.marked ? -1 : piece.text.indexOf(words);
      if (at < 0) return [piece];
      return [
        { text: piece.text.slice(0, at), marked: false },
        { text: words, marked: true },
        { text: piece.text.slice(at + words.length), marked: false },
      ];
    });
  return left;
});
</script>

<template>
  <template v-for="(piece, i) in pieces" :key="i"
    ><mark v-if="piece.marked">{{ piece.text }}</mark
    ><template v-else>{{ piece.text }}</template></template
  >
</template>

<style scoped>
mark {
  padding: 0 3px;
  border-radius: 3px;
  color: inherit;
  background: var(--warn-bg);
  box-decoration-break: clone;
}
</style>
