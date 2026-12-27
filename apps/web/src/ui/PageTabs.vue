<script setup lang="ts">
defineProps<{ label: string }>();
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
  <nav :aria-label="label" @keydown="move"><slot /></nav>
</template>
<style scoped>
nav {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}

nav > :deep(*) {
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
  nav {
    display: none;
  }
}

@media (max-width: 860px) {
  nav > :deep(*) {
    padding: 13px 10px;
  }
}
</style>
