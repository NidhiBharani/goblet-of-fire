<script setup lang="ts">
import { computed, ref } from 'vue';

/**
 * Text as it was written. It can be a whole file, so a long one starts folded after `lines`. What is
 * folded stays in the page, after an ellipsis: the browser's own search finds it and opens it.
 */
const props = withDefaults(defineProps<{ text: string; lines?: number | undefined }>(), {
  lines: 12,
});

const CHARACTERS_PER_LINE = 100;

const open = ref(false);
/** Where the fold is: after the last whole line that fits, or else the last whole word. */
const fold = computed(() => {
  const most = props.lines * CHARACTERS_PER_LINE;
  const start = props.text.split('\n', props.lines).join('\n');
  if (start.length <= most) return start.length;
  const cut = start.slice(0, most);
  return Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' ')) + 1 || most;
});
const start = computed(() => props.text.slice(0, fold.value));
const rest = computed(() => props.text.trimEnd().slice(fold.value));
</script>

<template>
  <div>
    <div class="text">
      <span>{{ rest && !open ? start.trimEnd() : start }}</span><span v-if="rest && !open">…</span
      ><span v-if="rest" :hidden="open ? undefined : 'until-found'" @beforematch="open = true">{{
        rest
      }}</span>
    </div>
    <button v-if="rest" type="button" class="link" :aria-expanded="open" @click="open = !open">
      {{ open ? 'Show less' : 'Show all' }}
    </button>
  </div>
</template>

<style scoped>
.text {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* Only a block can stay hidden until it is found. */
[hidden='until-found'] {
  display: block;
}

button {
  margin-top: 4px;
  font-family: 'Geist Variable', system-ui, sans-serif;
}

@media (max-width: 860px) {
  button {
    min-height: 44px;
  }
}
</style>
