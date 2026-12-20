import { computed, readonly, shallowRef } from "vue";
import { dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { ElementEventPayloadMap } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";
import { getElementFromPointWithoutHoneypot } from "@atlaskit/pragmatic-drag-and-drop/get-element-from-point-without-honey-pot";
import type { CleanupFn, Input } from "@atlaskit/pragmatic-drag-and-drop/types";
import { HierarchyEntry, HierarchyNode, ModelContext } from "../models/types";
import { useAppStore } from "../store/app";
import { useConfigStore } from "../store/config";
import { useHierarchyStore } from "../store/hierarchy";
import {
  canLinkTo,
  canMoveTo,
  HierarchyMove,
  HierarchyMoveTarget,
  isSameMoveTarget,
  toLinkGraph,
  toMoveGraph,
} from "../utils/helper/hierarchyMove";
import { getErrorMessage } from "../utils/helper/error";
import { getBaseNodeLabel } from "../utils/helper/modelHelper";
import { toHierarchyEntry } from "./useHierarchyChildren";

/** The drag data of hierarchy items, also used for cut items; `kind` tells it apart from other drags */
export type HierarchyDragData = HierarchyMove & { kind: "hierarchy-items" };

/**
 * What a drop does, named like the native drop effect it shows: `move` replaces the parent, `link` (Alt/Option held)
 * adds the target as another parent.
 */
export type HierarchyDropMode = "link" | "move";

/** How a row of a drop animates */
export type HierarchyRowAnimation = "enter" | "leave";

/** A component element that takes drops of hierarchy items, see `registerDropTarget` */
interface HierarchyDropTarget {
  element: HTMLElement;
  /** Where a drop goes, read at drag time; `null` if the element takes none */
  getTarget: () => HierarchyMoveTarget | null;
  /** A further condition of the component, e.g. where the pointer is */
  canDrop?: (input: Input) => boolean;
  /** The mode while accepted items are dragged over the element, `null` once they leave or are dropped */
  onModeChange: (mode: HierarchyDropMode | null) => void;
}

/** How a saved drop is reported */
interface DropOptions {
  /** No success toast, e.g. for a paste: the cut elements were dimmed, their disappearing is the feedback */
  silent?: boolean;
}

/** Rows of one column that grow in after a drop inserted them, or shrink away before a move removes them */
interface RowAnimation {
  kind: HierarchyRowAnimation;
  depth: number;
  uuids: Set<string>;
}

/** The Collection row a drag rests on, opened when the timer ends (see `updateSpringLoading`) */
interface SpringLoading {
  uuid: string;
  depth: number;
  timer: ReturnType<typeof setTimeout>;
}

/** A move or link that is being saved */
interface PendingMove {
  data: HierarchyDragData;
  target: HierarchyMoveTarget;
  mode: HierarchyDropMode;
}

/** The data of the running hierarchy drag, set by the monitor (see `registerDragMonitor`) */
const draggedData = shallowRef<HierarchyDragData | null>(null);

/** The move or link being saved. Blocks new drags and drops; its items and target stay marked until it is done. */
const pendingMove = shallowRef<PendingMove | null>(null);

const isMoving = computed<boolean>(() => pendingMove.value !== null);

/** The cut items waiting for a paste (Mod+X / Mod+V, the keyboard way to move). In memory only. */
const cutData = shallowRef<HierarchyDragData | null>(null);

/** How long the rows of a drop grow in or shrink away, as in the CSS of `HierarchyItem` */
const ROW_ANIMATION_MS = 200 as const;

/** How long a drag rests on a Collection row before it opens, as Finder's spring loading */
const SPRING_LOADING_MS = 700 as const;

/**
 * The rows a drop inserts (growing in) or takes out (shrinking away) of a column, while they animate. Only drops
 * animate; loading, filtering, creating and deleting stay instant.
 */
const animatedRows = shallowRef<RowAnimation[]>([]);

const springLoading = shallowRef<SpringLoading | null>(null);

/**
 * The drop mode for the current input: `link` while Alt/Option is held, else `move`.
 *
 * @param {Input} input - The current input of the drag.
 * @returns {HierarchyDropMode} The drop mode.
 */
function getDropMode(input: Input): HierarchyDropMode {
  return input.altKey ? "link" : "move";
}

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
 * Stops the timer that would open the Collection row a drag rests on.
 *
 * @returns {void} This function does not return a value.
 */
function stopSpringLoading(): void {
  if (springLoading.value) {
    clearTimeout(springLoading.value.timer);
    springLoading.value = null;
  }
}

/**
 * Drag and drop and cut and paste of hierarchy items: the drag data, the drop checks and the move. The model rules and
 * the graph are in `hierarchyMove`; this adds the view state (selection, columns) and the save.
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
    selectItem,
    setParentCount,
    updatePath,
  } = useHierarchyStore();

  /**
   * Animates rows of a column for {@linkcode ROW_ANIMATION_MS}, then calls back, e.g. to remove the rows that shrank.
   *
   * @param {RowAnimation} animation - The rows and how they animate.
   * @param {() => void} [onEnd] - Called when the animation is over.
   * @returns {void} This function does not return a value.
   */
  function animateRows(animation: RowAnimation, onEnd?: () => void): void {
    animatedRows.value = [...animatedRows.value, animation];
    setTimeout(() => {
      animatedRows.value = animatedRows.value.filter((other: RowAnimation) => other !== animation);
      onEnd?.();
    }, ROW_ANIMATION_MS);
  }

  /**
   * Updates the columns after a move or link without refetching: the items are put at the top of the column listing
   * the new parent's children, if one is shown. A move also takes them out of the column listing them now (looked up
   * again, the columns may have changed since a cut) and cuts the path there if it ran through a moved item, which
   * also ends a multiselection there, after the rows shrank away. Updates the items' number of parents (a target the
   * open column already lists them under adds none; unknown otherwise, so counted as new) and ends a cut of them.
   *
   * @param {PendingMove} move - What was moved or linked, where to and how.
   * @param {DropOptions} options - How the drop is reported.
   * @returns {void} This function does not return a value.
   */
  function applyDrop({ data, target, mode }: PendingMove, options: DropOptions): void {
    const uuids = new Set<string>(data.items.map((item: HierarchyNode) => item.properties.uuid));
    const context: ModelContext = getModelContext();

    const sourceDepth: number = getListingDepth(data.sourceParent);
    const targetDepth: number = getListingDepth(target.parent);
    // Items the open target column already lists were in the target before: the server kept that relation
    const listedInTarget = new Set<string>(
      target.parent ? (levels.value[targetDepth]?.entries ?? []).map((entry: HierarchyEntry) => entry.node.properties.uuid) : [],
    );
    const removedParents: number = mode === "move" && data.sourceParent ? 1 : 0;
    const items: HierarchyNode[] = data.items.map((item: HierarchyNode) => {
      const parentCount: number | undefined = item.meta?.parentCount;

      if (parentCount === undefined) {
        return item;
      }

      const addedParents: number = target.parent && !listedInTarget.has(item.properties.uuid) ? 1 : 0;
      const newCount: number = parentCount + addedParents - removedParents;

      setParentCount(item.properties.uuid, newCount);

      return { ...item, meta: { ...item.meta, parentCount: newCount } };
    });
    const entries: HierarchyEntry[] = items.map((item: HierarchyNode) => toHierarchyEntry(context, item));

    if (mode === "move" && sourceDepth !== -1) {
      animateRows({ kind: "leave", depth: sourceDepth, uuids }, () => removeFromSource(data.sourceParent, uuids));
    }

    if (targetDepth !== -1) {
      addEntriesToLevel(targetDepth, entries);
      animateRows({ kind: "enter", depth: targetDepth, uuids: new Set([...uuids].filter((uuid) => !listedInTarget.has(uuid))) });
    }

    forgetCut([...uuids]);

    if (options.silent) {
      return;
    }

    addToastMessage({
      severity: "success",
      summary: mode === "move" ? "Moved" : "Linked",
      detail: data.items.length > 1 ? `${data.items.length} elements` : "",
      life: 2000,
    });
  }

  /**
   * Whether a drop of the dragged items on a target would move or link them, see {@linkcode canMoveTo} and
   * {@linkcode canLinkTo}. Never while a move or link is being saved.
   *
   * @param {HierarchyDragData} data - The drag data.
   * @param {HierarchyMoveTarget} target - The target.
   * @param {HierarchyDropMode} mode - What the drop does.
   * @returns {boolean} `true` if the target accepts the drop.
   */
  function canDropOn(data: HierarchyDragData, target: HierarchyMoveTarget, mode: HierarchyDropMode): boolean {
    const canDrop = mode === "move" ? canMoveTo : canLinkTo;

    return !isMoving.value && canDrop(getModelContext(), data, target, path.value);
  }

  /**
   * Whether the items of a column may be moved, and whether items may be moved into it: it needs a place in the
   * database (a `PART_OF` level, not the first column of a tag or smart view) and a listing that isn't reloading.
   *
   * @param {number} depth - The column.
   * @returns {boolean} `true` if moving is possible there.
   */
  function canMoveFromLevel(depth: number): boolean {
    const state = levels.value[depth]?.state;

    return (depth > 0 || root.value.kind === "database") && !!state && !(state.isLoading && state.cursor === null);
  }

  /**
   * Whether a drag or cut may start: not while a move or an update of the focus pane is being saved. Where it may
   * start is decided by {@linkcode canMoveFromLevel}.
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
      sourceParent: depth > 0 ? (levels.value[depth - 1]?.activeItem ?? null) : null,
    };
  }

  /**
   * Cuts the multiselection, or else the focused item, for a later paste (see {@linkcode pasteCut}). Not where moving
   * isn't possible. Replaces an earlier cut. The cut items are dimmed, there is no toast.
   *
   * @returns {void} This function does not return a value.
   */
  function cutSelection(): void {
    const depth: number = multiSelection.value?.depth ?? path.value.length - 1;
    const node: HierarchyNode | undefined = multiSelection.value?.items[0] ?? path.value[depth];

    if (!node || !canStartDrag() || !canMoveFromLevel(depth)) {
      return;
    }

    cutData.value = createDragData(node, depth);
  }

  /**
   * Moves the dragged items to a target, or links them to it, in one write and updates the columns. Does nothing while
   * another move or link is being saved or if the target doesn't accept the items (anymore). A failed write changes
   * nothing and shows the error.
   *
   * @param {HierarchyDragData} data - The drag data.
   * @param {HierarchyMoveTarget} target - Where the items go.
   * @param {HierarchyDropMode} mode - What the drop does.
   * @param {DropOptions} [options] - How a saved drop is reported.
   * @returns {Promise<void>} Resolves when the drop is saved and shown, or failed.
   */
  async function dropOn(
    data: HierarchyDragData,
    target: HierarchyMoveTarget,
    mode: HierarchyDropMode,
    options: DropOptions = {},
  ): Promise<void> {
    if (!canDropOn(data, target, mode)) {
      return;
    }

    const context: ModelContext = getModelContext();
    const move: PendingMove = { data, target, mode };

    pendingMove.value = move;

    try {
      await api.saveGraph(
        mode === "link" && target.parent ? toLinkGraph(context, data, target.parent) : toMoveGraph(context, data, target.parent),
      );
    } catch (error: unknown) {
      console.error(`Error saving the ${mode}:`, error);
      addToastMessage({
        severity: "error",
        summary: mode === "move" ? "Not moved" : "Not linked",
        detail: getErrorMessage(error, `The elements could not be ${mode === "move" ? "moved" : "linked"}.`),
        life: 8000,
      });

      return;
    } finally {
      pendingMove.value = null;
    }

    applyDrop(move, options);
  }

  /**
   * Ends the cut: completely, or only if it holds one of the given items (they were moved or deleted).
   *
   * @param {string[]} [uuids] - The uuids of changed items.
   * @returns {void} This function does not return a value.
   */
  function forgetCut(uuids?: string[]): void {
    if (!uuids || cutData.value?.items.some((item: HierarchyNode) => uuids.includes(item.properties.uuid))) {
      cutData.value = null;
    }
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
   * Where a paste goes, following the drop rules: into the focused item if it is a Collection, else into the column
   * holding the focus or the multiselection (its parent), and to the top level if nothing is selected.
   *
   * @returns {HierarchyMoveTarget | null} The target, `null` if the column takes no items.
   */
  function getPasteTarget(): HierarchyMoveTarget | null {
    const focused: HierarchyNode | undefined = multiSelection.value ? undefined : path.value[path.value.length - 1];
    const depth: number = multiSelection.value?.depth ?? Math.max(0, path.value.length - 1);

    if (focused && getBaseNodeLabel(getModelContext(), focused) === "Collection") {
      return { parent: focused, columnIndex: depth };
    }

    if (!canMoveFromLevel(depth)) {
      return null;
    }

    return { parent: depth > 0 ? (levels.value[depth - 1]?.activeItem ?? null) : null, columnIndex: depth };
  }

  /**
   * How a row animates after a drop, see {@linkcode animateRows}.
   *
   * @param {string} uuid - The item's uuid.
   * @param {number} depth - The item's column.
   * @returns {HierarchyRowAnimation | null} The animation, `null` if the row doesn't animate.
   */
  function getRowAnimation(uuid: string, depth: number): HierarchyRowAnimation | null {
    return (
      animatedRows.value.find((animation: RowAnimation) => animation.depth === depth && animation.uuids.has(uuid))?.kind ?? null
    );
  }

  /**
   * Whether an item is dimmed: dragged, cut, or moved by the write being saved (a link leaves it in place).
   *
   * @param {string} uuid - The item's uuid.
   * @returns {boolean} `true` if the item is dimmed.
   */
  function isItemDimmed(uuid: string): boolean {
    const moved: HierarchyDragData | null = pendingMove.value?.mode === "move" ? pendingMove.value.data : null;

    return [draggedData.value, cutData.value, moved].some(
      (data) => data?.items.some((item: HierarchyNode) => item.properties.uuid === uuid) ?? false,
    );
  }

  /**
   * Whether a drag rests on a Collection row that opens when it stays (spring loading), whether or not it takes the drop.
   *
   * @param {string} uuid - The row's uuid.
   * @param {number} depth - The row's column.
   * @returns {boolean} `true` while the row waits to open.
   */
  function isSpringLoading(uuid: string, depth: number): boolean {
    return springLoading.value?.uuid === uuid && springLoading.value.depth === depth;
  }

  /**
   * Whether a move or link into a target is being saved.
   *
   * @param {HierarchyMoveTarget | null} target - The target.
   * @returns {boolean} `true` while saving into it.
   */
  function isSavingInto(target: HierarchyMoveTarget | null): boolean {
    return !!target && !!pendingMove.value && isSameMoveTarget(pendingMove.value.target, target);
  }

  /**
   * Moves the cut items to the paste target (see {@linkcode getPasteTarget}), without a success toast. A target that
   * doesn't take them keeps the cut; after the write, successful or not, the cut is over (a failure means it is
   * outdated).
   *
   * @returns {Promise<void>} Resolves when the move is saved and shown, or failed.
   */
  async function pasteCut(): Promise<void> {
    const data: HierarchyDragData | null = cutData.value;

    if (!data || isMoving.value) {
      return;
    }

    const target: HierarchyMoveTarget | null = getPasteTarget();

    if (!target || !canDropOn(data, target, "move")) {
      addToastMessage({ severity: "warn", summary: "Not moved", detail: "The elements can't be moved here.", life: 4000 });

      return;
    }

    await dropOn(data, target, "move", { silent: true });
    forgetCut();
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
      onDrag: ({ location }) => updateSpringLoading(location.current.input),
      onDrop: () => {
        stopSpringLoading();
        draggedData.value = null;
      },
    });
  }

  /**
   * Makes an element a drop target for hierarchy items: it takes those the rules allow at its target (see
   * {@linkcode canDropOn}), shows the move or link cursor and moves or links them on drop.
   *
   * @param {HierarchyDropTarget} dropTarget - The element, its target and the callbacks.
   * @returns {CleanupFn} Removes the drop target.
   */
  function registerDropTarget({ element, getTarget, canDrop, onModeChange }: HierarchyDropTarget): CleanupFn {
    return dropTargetForElements({
      element,
      canDrop: ({ source, input }) => {
        const target: HierarchyMoveTarget | null = getTarget();

        return (
          !!target &&
          isHierarchyDrag(source.data) &&
          (canDrop?.(input) ?? true) &&
          canDropOn(source.data, target, getDropMode(input))
        );
      },
      getDropEffect: ({ input }) => getDropMode(input),
      onDragEnter: ({ location }) => onModeChange(getDropMode(location.current.input)),
      onDrag: ({ location }) => onModeChange(getDropMode(location.current.input)),
      onDragLeave: () => onModeChange(null),
      onDrop: ({ source, location }) => {
        const target: HierarchyMoveTarget | null = getTarget();

        onModeChange(null);

        if (target && isHierarchyDrag(source.data)) {
          void dropOn(source.data, target, getDropMode(location.current.input));
        }
      },
    });
  }

  /**
   * Takes moved items out of the column listing them (looked up again, the columns may have changed in the meantime)
   * and cuts the path there if it ran through one of them, which also ends a multiselection there.
   *
   * @param {HierarchyNode | null} sourceParent - The parent the items were listed under.
   * @param {Set<string>} uuids - The moved items.
   * @returns {void} This function does not return a value.
   */
  function removeFromSource(sourceParent: HierarchyNode | null, uuids: Set<string>): void {
    const depth: number = getListingDepth(sourceParent);

    if (depth === -1) {
      return;
    }

    const pathItemUuid: string | undefined = path.value[depth]?.properties.uuid;

    removeEntriesFromLevel(depth, [...uuids]);

    if (multiSelection.value?.depth === depth || (pathItemUuid && uuids.has(pathItemUuid))) {
      updatePath(path.value.slice(0, depth));
    }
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
   * Spring loading: a drag resting on a Collection row for {@linkcode SPRING_LOADING_MS} opens it, so deeper Collections
   * are reachable without letting go. Also a Collection refusing the drop opens, as it may hold accepting ones. Not the
   * open path item, a dragged item, or while a move is saved.
   *
   * @param {Input} input - The current input of the drag.
   * @returns {void} This function does not return a value.
   */
  function updateSpringLoading(input: Input): void {
    const row: HTMLElement | null =
      getElementFromPointWithoutHoneypot({ x: input.clientX, y: input.clientY })?.closest<HTMLElement>(
        ".hierarchy-item.collection",
      ) ?? null;
    const uuid: string | undefined = row?.dataset.nodeUuid;
    const depth: number = Number(row?.dataset.depth);

    if (springLoading.value && springLoading.value.uuid === uuid && springLoading.value.depth === depth) {
      return;
    }

    stopSpringLoading();

    if (
      !uuid ||
      Number.isNaN(depth) ||
      isMoving.value ||
      path.value[depth]?.properties.uuid === uuid ||
      draggedData.value?.items.some((item: HierarchyNode) => item.properties.uuid === uuid)
    ) {
      return;
    }

    const open = (): void => {
      springLoading.value = null;

      const entry: HierarchyEntry | undefined = levels.value[depth]?.entries.find(
        (other: HierarchyEntry) => other.node.properties.uuid === uuid,
      );

      if (entry) {
        selectItem(entry.node, depth);
      }
    };

    springLoading.value = { uuid, depth, timer: setTimeout(open, SPRING_LOADING_MS) };
  }

  return {
    cutData: readonly(cutData),
    draggedData: readonly(draggedData),
    isMoving,
    canMoveFromLevel,
    canStartDrag,
    createDragData,
    cutSelection,
    forgetCut,
    getRowAnimation,
    isItemDimmed,
    isSavingInto,
    isSpringLoading,
    pasteCut,
    registerDragMonitor,
    registerDropTarget,
    setDragPreview,
  };
}
