import { computed, onScopeDispose, ref, watch, type ComputedRef } from 'vue';

/**
 * A long list is added to the page a part at a time, so that the page opens and answers at once, and all
 * of it is there a moment later: the browser's search, the keyboard and a screen reader need every row,
 * which virtual rows would take away.
 */
export function useParts(total: () => number): {
  added: ComputedRef<number>;
  complete: ComputedRef<boolean>;
} {
  const count = ref(1);
  const complete = computed(() => count.value >= total());
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    [count, complete],
    () => {
      clearTimeout(timer);
      // A timer and not a frame: a page in the background has no frames, and is still complete.
      if (!complete.value) timer = setTimeout(() => (count.value += 1));
    },
    { immediate: true, flush: 'post' },
  );
  onScopeDispose(() => {
    clearTimeout(timer);
  });
  return { added: computed(() => count.value), complete };
}
