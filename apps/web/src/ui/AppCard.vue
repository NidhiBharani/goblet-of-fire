<script setup lang="ts">
import { useId } from 'vue';

/** A titled part of a page. `aside` is what stands opposite the title: a legend, a filter, a button. */
defineProps<{
  title?: string;
  /** No padding inside, for a list or a conversation that draws its own edges. */
  flush?: boolean;
}>();
const id = useId();
</script>

<template>
  <section class="card stack" :class="{ flush }" :aria-labelledby="title ? id : undefined">
    <header v-if="title || $slots.aside || $slots.title">
      <h2 :id="id">
        <slot name="title">{{ title }}</slot>
      </h2>
      <div v-if="$slots.aside" class="aside"><slot name="aside" /></div>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.card {
  min-width: 0;
}

header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 14px;
  min-height: 22px;
}

h2,
.aside {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.aside {
  color: var(--muted);
}

.flush {
  gap: 0;
  padding: 0;
}

.flush > header {
  padding: 9px 14px;
  border-bottom: 1px solid var(--border);
}
</style>
