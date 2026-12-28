import { onScopeDispose, ref, watch, type Ref } from 'vue';

/** Whether a box that scrolls sideways has more to its left and to its right. Its content is its first child. */
export function useSideways(box: Readonly<Ref<HTMLElement | null>>): {
  left: Ref<boolean>;
  right: Ref<boolean>;
} {
  const left = ref(false);
  const right = ref(false);
  function measure(): void {
    if (!box.value) return;
    const { scrollLeft, scrollWidth, clientWidth } = box.value;
    // A part of a pixel is no reason to scroll.
    left.value = scrollLeft > 1;
    right.value = scrollWidth - clientWidth - scrollLeft > 1;
  }
  const sizes = new ResizeObserver(measure);
  watch(
    box,
    (element, before) => {
      sizes.disconnect();
      before?.removeEventListener('scroll', measure);
      if (!element) return;
      element.addEventListener('scroll', measure, { passive: true });
      sizes.observe(element);
      if (element.firstElementChild) sizes.observe(element.firstElementChild);
    },
    { flush: 'post', immediate: true },
  );
  onScopeDispose(() => {
    sizes.disconnect();
  });
  return { left, right };
}
