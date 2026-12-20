import { computed, readonly, shallowRef } from "vue";
import { monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { ElementEventPayloadMap } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";
import type { CleanupFn } from "@atlaskit/pragmatic-drag-and-drop/types";
import { HierarchyEntry, HierarchyNode, ModelContext } from "../models/types";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { useHierarchyStore } from "../store/hierarchy";
import { canMoveTo, HierarchyMove, HierarchyMoveTarget, toMoveGraph } from "../utils/helper/hierarchyMove";
import { getErrorMessage } from "../utils/helper/error";

/** The drag data of hierarchy items; `kind` tells it apart from other drags */
export type HierarchyDragData = HierarchyMove & { kind: "hierarchy-items" };

/** A move that is being saved */
interface PendingMove {
  data: HierarchyDragData;
  target: HierarchyMoveTarget;
}

/** The data of the running hierarchy drag, set by the monitor (see `registerDragMonitor`) */
const draggedData = shallowRef<HierarchyDragData | null>(null);

/** The move being saved. Blocks new drags and drops; its items and target stay marked until it is done. */
const pendingMove = shallowRef<PendingMove | null>(null);

const isMoving = computed<boolean>(() => pendingMove.value !== null);

/**
 * Whether drag data belongs to a drag of hierarchy items.
 *
 * @param {object} data - The drag data of a drag source.
 * @returns {boolean} `true` for hierarchy items.
 */
export function isHierarchyDrag(data: object): data is HierarchyDragData {
  return "kind" in data && data.kind === "hierarchy-items";
}

/**
 * Drag and drop of hierarchy items: the drag data, the drop checks and the move. The model rules and the graph are in
 * `hierarchyMove`; this adds the view state (selection, columns) and the save.
 */
export function useHierarchyDragDrop() {
  const { api, addToastMessage } = useAppStore();
  const { getModelContext } = useConfigStore();
  const {
    hasPendingUpdates,
    levels,
    multiSelection,
    path,
    root,
    selectedUuids,
    addEntriesToLevel,
    removeEntriesFromLevel,
    updatePath,
  } = useHierarchyStore();

  /**
   * Updates the columns after a move without refetching: the items leave their column and are put at the top of the
   * column listing the new parent's children, if one is shown. The path is cut at the source column if it ran through a
   * moved item, which also ends a multiselection there.
   *
   * @param {HierarchyDragData} data - What was moved.
   * @param {HierarchyMoveTarget} target - Where it went.
   * @returns {void} This function does not return a value.
   */
  function applyMove(data: HierarchyDragData, target: HierarchyMoveTarget): void {
    const uuids = new Set<string>(data.items.map((item: HierarchyNode) => item.properties.uuid));
    const entries: HierarchyEntry[] = (levels.value[data.sourceDepth]?.entries ?? []).filter((e: HierarchyEntry) =>
      uuids.has(e.node.properties.uuid),
    );
    const targetDepth: number = getListingDepth(target.parent);

    removeEntriesFromLevel(data.sourceDepth, [...uuids]);

    if (targetDepth !== -1) {
      addEntriesToLevel(targetDepth, entries);
    }

    const pathItemUuid: string | undefined = path.value[data.sourceDepth]?.properties.uuid;

    if (multiSelection.value?.depth === data.sourceDepth || (pathItemUuid && uuids.has(pathItemUuid))) {
      updatePath(path.value.slice(0, data.sourceDepth));
    }

    addToastMessage({
      severity: "success",
      summary: "Moved",
      detail: data.items.length > 1 ? `${data.items.length} elements` : "",
      life: 2000,
    });
  }

  /**
   * Whether a drop of the dragged items on a target would move them, see {@linkcode canMoveTo}. Never while a move is
   * being saved.
   *
   * @param {HierarchyDragData} data - The drag data.
   * @param {HierarchyMoveTarget} target - The target.
   * @returns {boolean} `true` if the target accepts the drop.
   */
  function canDropOn(data: HierarchyDragData, target: HierarchyMoveTarget): boolean {
    return !isMoving.value && canMoveTo(getModelContext(), data, target, path.value);
  }

  /**
   * Whether a drag may start: not while a move or an update of the focus pane is being saved. Where a column allows
   * dragging at all is the column's decision.
   *
   * @returns {boolean} `true` if dragging is possible.
   */
  function canStartDrag(): boolean {
    return !isMoving.value && !hasPendingUpdates.value;
  }

  /**
   * The drag data for a drag starting on an item: the column's multiselection if the item is part of it, else the item
   * alone, with the column's parent as the source.
   *
   * @param {HierarchyNode} node - The item the drag starts on.
   * @param {number} depth - Its column.
   * @returns {HierarchyDragData} The drag data.
   */
  function createDragData(node: HierarchyNode, depth: number): HierarchyDragData {
    const isInMultiSelection: boolean = multiSelection.value?.depth === depth && selectedUuids.value.has(node.properties.uuid);

    return {
      kind: "hierarchy-items",
      items: isInMultiSelection && multiSelection.value ? [...multiSelection.value.items] : [node],
      sourceDepth: depth,
      sourceParent: depth > 0 ? (levels.value[depth - 1]?.activeItem ?? null) : null,
    };
  }

  /**
   * The column that lists a parent's children: the one after the parent's column, or the first column for the top
   * level of the database root.
   *
   * @param {HierarchyNode | null} parent - The parent, `null` for the top level.
   * @returns {number} The level index, `-1` if no such column is shown.
   */
  function getListingDepth(parent: HierarchyNode | null): number {
    if (!parent) {
      return root.value.kind === "database" ? 0 : -1;
    }

    return levels.value.findIndex((level) => level.parentUuid === parent.properties.uuid);
  }

  /**
   * Moves the dragged items to a target in one write and updates the columns. Does nothing while another move is
   * being saved or if the target doesn't accept the items (anymore). A failed write changes nothing and shows the
   * error.
   *
   * @param {HierarchyDragData} data - The drag data.
   * @param {HierarchyMoveTarget} target - Where the items go.
   * @returns {Promise<void>} Resolves when the move is saved and shown, or failed.
   */
  async function moveTo(data: HierarchyDragData, target: HierarchyMoveTarget): Promise<void> {
    if (!canDropOn(data, target)) {
      return;
    }

    const context: ModelContext = getModelContext();

    pendingMove.value = { data, target };

    try {
      await api.saveGraph(toMoveGraph(context, data, target.parent));
    } catch (error: unknown) {
      console.error("Error moving the items:", error);
      addToastMessage({
        severity: "error",
        summary: "Not moved",
        detail: getErrorMessage(error, "The elements could not be moved."),
        life: 8000,
      });

      return;
    } finally {
      pendingMove.value = null;
    }

    applyMove(data, target);
  }

  /**
   * Shows "3 elements" next to the pointer as the drag image of a multiselection. A single item keeps the browser's image
   * of its row. Rendered outside the component, so the styles are inline.
   *
   * @param {ElementEventPayloadMap["onGenerateDragPreview"]} payload - The payload of `onGenerateDragPreview`.
   * @returns {void} This function does not return a value.
   */
  function setDragPreview({ source, nativeSetDragImage }: ElementEventPayloadMap["onGenerateDragPreview"]): void {
    if (!isHierarchyDrag(source.data) || source.data.items.length < 2) {
      return;
    }

    const count: number = source.data.items.length;

    setCustomNativeDragPreview({
      nativeSetDragImage,
      getOffset: pointerOutsideOfPreview({ x: "12px", y: "8px" }),
      render: ({ container }) => {
        const badge: HTMLDivElement = document.createElement("div");

        badge.textContent = `${count} elements`;
        Object.assign(badge.style, {
          padding: "0.25rem 0.5rem",
          borderRadius: "4px",
          backgroundColor: "var(--p-primary-color)",
          color: "var(--p-primary-contrast-color)",
          fontSize: "0.85rem",
          fontWeight: "600",
        } satisfies Partial<CSSStyleDeclaration>);

        container.append(badge);
      },
    });
  }

  /**
   * Tracks the running drag of hierarchy items in {@linkcode draggedData}. Register once, in the view; a cancelled
   * drag or a drag source removed during the drag also ends it.
   *
   * @returns {CleanupFn} Removes the monitor.
   */
  function registerDragMonitor(): CleanupFn {
    return monitorForElements({
      canMonitor: ({ source }) => isHierarchyDrag(source.data),
      onDragStart: ({ source }) => {
        draggedData.value = isHierarchyDrag(source.data) ? source.data : null;
      },
      onDrop: () => {
        draggedData.value = null;
      },
    });
  }

  return {
    draggedData: readonly(draggedData),
    isMoving,
    // Read-only, without `DeepReadonly` typing
    pendingMove: computed<PendingMove | null>(() => pendingMove.value),
    canDropOn,
    canStartDrag,
    createDragData,
    moveTo,
    registerDragMonitor,
    setDragPreview,
  };
}
