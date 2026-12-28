<script setup lang="ts">
import { computed } from 'vue';

/** A person, with the same coloured initial everywhere. */
const props = defineProps<{ name: string }>();
const COLOURS = 5;
const colour = computed(() => {
  const sum = Array.from(props.name).reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return `var(--avatar-${String((sum % COLOURS) + 1)})`;
});
</script>

<template>
  <span class="person">
    <i :style="{ background: colour }" aria-hidden="true">{{ name.charAt(0).toUpperCase() }}</i>
    <span class="text"
      >{{ name }}<span v-if="$slots.default" class="muted"><slot /></span
    ></span>
  </span>
</template>

<style scoped>
.person {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  font-weight: 500;
}

i {
  display: grid;
  flex: none;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  color: var(--on-solid);
  font-style: normal;
  font-weight: 600;
  line-height: 1;
}

.text {
  min-width: 0;
  /* Unlike `anywhere`, it keeps a column of a table as wide as its longest word. */
  overflow-wrap: break-word;
}

.muted {
  display: block;
  font-weight: 400;
}
</style>
