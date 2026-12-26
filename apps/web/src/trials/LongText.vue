<script setup lang="ts">
import { computed, ref } from 'vue';

/** Text as it was written. It can be a whole file, so a long one starts folded. */
const props = defineProps<{ text: string }>();

const FOLDED_LINES = 12;
const FOLDED_CHARACTERS = 1_200;

const open = ref(false);
const start = computed(() =>
  props.text.split('\n', FOLDED_LINES).join('\n').slice(0, FOLDED_CHARACTERS),
);
const isLong = computed(() => start.value.length < props.text.trimEnd().length);
</script>

<template>
  <div>
    <div class="text">{{ isLong && !open ? start : text }}</div>
    <button v-if="isLong" type="button" :aria-expanded="open" @click="open = !open">
      {{ open ? 'Show less' : 'Show all' }}
    </button>
  </div>
</template>

<style scoped>
.text {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

button {
  margin-top: 4px;
  padding: 0;
  border: 0;
  color: var(--accent);
  background: none;
  font-family: 'Geist Variable', system-ui, sans-serif;
  font-weight: 500;
  cursor: pointer;
}

button:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 860px) {
  button {
    min-height: 44px;
  }
}
</style>
