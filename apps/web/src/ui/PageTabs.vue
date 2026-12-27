<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { nextTick, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSideways } from './use-sideways';

defineProps<{ label: string }>();

const row = useTemplateRef<HTMLElement>('row');
const { left, right } = useSideways(row);
const route = useRoute();
// On a phone the row scrolls, so the open tab is brought into it.
watch(
  () => route.path,
  async () => {
    await nextTick();
    row.value
      ?.querySelector('[aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  },
  { immediate: true },
);

// These tabs change pages. Keep native link activation and skip unavailable pages.
function move(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  if (!(event.currentTarget instanceof HTMLElement) || !(event.target instanceof HTMLAnchorElement))
    return;
  const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[href]'));
  const current = links.indexOf(event.target);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? links.length - 1
        : current + (event.key === 'ArrowRight' ? 1 : -1);
  event.preventDefault();
  links[(next + links.length) % links.length]?.focus();
}
</script>
<template>
  <div class="tabs">
    <nav ref="row" :aria-label="label" @keydown="move">
      <div class="row"><slot /></div>
    </nav>
    <ChevronLeft v-if="left" class="more left" :size="16" aria-hidden="true" />
    <ChevronRight v-if="right" class="more right" :size="16" aria-hidden="true" />
  </div>
</template>
<style scoped>
.tabs {
  position: relative;
  min-width: 0;
}

nav {
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}

.row {
  display: flex;
  gap: 2px;
  width: max-content;
}

/* The row goes on past this edge. */
.more {
  position: absolute;
  top: 0;
  width: 20px;
  height: calc(100% - 1px);
  color: var(--muted);
  background: var(--bg);
  pointer-events: none;
}

.left {
  left: 0;
}

.right {
  right: 0;
}

.row > :deep(*) {
  padding: 7px 10px 8px;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-weight: 500;
  white-space: nowrap;
}

:deep(a:hover) {
  color: var(--text);
}

:deep(a:focus-visible) {
  outline-offset: -2px;
}

:deep([aria-current]) {
  border-bottom-color: var(--accent);
  color: var(--text);
  font-weight: 600;
}

:deep([aria-disabled]) {
  color: var(--disabled);
  cursor: default;
}

@media print {
  .tabs {
    display: none;
  }
}

@media (max-width: 860px) {
  .row > :deep(*) {
    padding: 13px 10px;
  }
}
</style>
