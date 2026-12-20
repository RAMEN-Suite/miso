import { computed, readonly, shallowRef, watch } from "vue";
import type { ComputedRef, Ref, ShallowRef } from "vue";
import type { Input } from "@atlaskit/pragmatic-drag-and-drop/types";
import { HierarchyDropMode, useHierarchyDragDrop } from "./useHierarchyDragDrop";
import type { HierarchyMoveTarget } from "../utils/helper/hierarchyMove";

/** The state of a drop target for its component, see `useHierarchyDropTarget` */
interface HierarchyDropTargetState {
  /** What a drop would do, `null` if nothing the target accepts is dragged over it */
  dropMode: Readonly<ShallowRef<HierarchyDropMode | null>>;
  /** Whether a move or link into the target is being saved */
  isSaving: ComputedRef<boolean>;
}

/**
 * Makes a component's element a drop target for hierarchy items while it is mounted (see `registerDropTarget`).
 *
 * @param {Readonly<Ref<HTMLElement | null>>} element - The element, `null` for none.
 * @param {() => HierarchyMoveTarget | null} getTarget - Where a drop goes, read at drag time.
 * @param {(input: Input) => boolean} [canDrop] - A further condition, e.g. where the pointer is.
 * @returns {HierarchyDropTargetState} What a drop would do and whether one is being saved.
 */
export function useHierarchyDropTarget(
  element: Readonly<Ref<HTMLElement | null>>,
  getTarget: () => HierarchyMoveTarget | null,
  canDrop?: (input: Input) => boolean,
): HierarchyDropTargetState {
  const { isSavingInto, registerDropTarget } = useHierarchyDragDrop();
  const dropMode = shallowRef<HierarchyDropMode | null>(null);

  watch(element, (current, _, onCleanup) => {
    if (!current) {
      return;
    }

    onCleanup(
      registerDropTarget({
        element: current,
        getTarget,
        canDrop,
        onModeChange: (mode) => {
          dropMode.value = mode;
        },
      }),
    );
  });

  return { dropMode: readonly(dropMode), isSaving: computed<boolean>(() => isSavingInto(getTarget())) };
}
