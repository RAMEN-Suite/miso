import { MaybeRefOrGetter, Ref, ref } from "vue";
import { useDebounceFn, useEventListener } from "@vueuse/core";

/**
 * Whether an element scrolled within the last `idle` ms, e.g. to show its scrollbar while it scrolls. Not VueUse's
 * `useScroll().isScrolling`: that ends on `scrollend`, which fires immediately after an instant jump (keyboard navigation).
 *
 * @param {MaybeRefOrGetter<HTMLElement | null>} target - The scrolling element.
 * @param {number} idle - How long it counts as scrolling after the last scroll event, in ms.
 * @returns {Ref<boolean>} Whether it is scrolling.
 */
export function useIsScrolling(target: MaybeRefOrGetter<HTMLElement | null>, idle: number = 1000): Ref<boolean> {
  const isScrolling: Ref<boolean> = ref(false);

  const endScrolling = useDebounceFn(() => {
    isScrolling.value = false;
  }, idle);

  useEventListener(
    target,
    "scroll",
    () => {
      isScrolling.value = true;
      void endScrolling();
    },
    { passive: true },
  );

  return isScrolling;
}
