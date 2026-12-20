import { computed, EffectScope, effectScope, readonly, ref, watch } from "vue";
import { until } from "@vueuse/core";
import {
  FilterRule,
  FilterSpec,
  HierarchyEntry,
  HierarchyPath,
  HierarchyNode,
  HierarchyRoot,
  Level,
  LevelQuery,
  LevelState,
  FocusData,
  MultiSelection,
} from "../models/types";
import { useAppStore } from "./app";
import { useConfigStore } from "./config";
import { useSmartViewsStore } from "./smartViews";
import { cloneDeep } from "../utils/helper/helper";
import { addExistingNode, toGraphNode } from "../utils/helper/editGraph";
import { getBaseNodeLabel } from "../utils/helper/modelHelper";
import { getErrorMessage } from "../utils/helper/error";
import { useTextPreview } from "../composables/useTextPreview";
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- This is used in the TSDoc as reference, so keep it
import type HierarchyColumn from "../components/HierarchyColumn.vue";

const scope: EffectScope = effectScope(true);

let store: ReturnType<typeof createStore> | undefined = undefined;

/**
 * Builds the single hierarchy store instance: its state, its functions and the watcher that derives
 * `levels` and `focus` from `path`.
 *
 * Everything is created inside a detached {@link EffectScope} to keep the watcher bound to the store. Otherwise,
 * the watcher and its callback functions would have to live outside of the {@linkcode useHierarchyStore} function
 * which would kind of destroy the store's encapsulation.
 *
 * @returns The store's public surface, or `undefined` if the scope has been
 * stopped, in which case the callback never ran at all.
 */
function createStore() {
  return scope.run(() => {
    const { api, addToastMessage } = useAppStore();
    const { getAllCollectionAttributes, getHierarchyClassifierRefs, getModelContext } = useConfigStore();
    const { getSmartViewFilters } = useSmartViewsStore();
    const { getTextPreviewShapeRefs } = useTextPreview();

    const levels = ref<Level[]>([]);
    const focus = ref<FocusData | null>(null);
    const path = ref<HierarchyPath>([]);
    const root = ref<HierarchyRoot>({ kind: "database" });

    /**
     * Number of updates still running in the focus pane (property autosaves, annotation saves). Cancels other
     * operations like deleting.
     */
    const pendingUpdates = ref<number>(0);
    const hasPendingUpdates = computed<boolean>(() => pendingUpdates.value > 0);
    const isFetchingFocus = ref<boolean>(false);

    /**
     * Several items selected in one column. `path` ends at the column's parent, so no column right of it is shown.
     * Cleared by {@linkcode updatePath}.
     */
    const multiSelection = ref<MultiSelection | null>(null);

    /** Read-only, without `DeepReadonly` typing. */
    const currentMultiSelection = computed<MultiSelection | null>(() => multiSelection.value);

    /** UUIDs of the multiselected items, for fast lookups. */
    const selectedUuids = computed<Set<string>>(
      () => new Set<string>(multiSelection.value?.items.map((item: HierarchyNode) => item.properties.uuid) ?? []),
    );

    let focusController: AbortController | null = null;

    /**
     * Puts entries at the top of a column without refetching, e.g. after moving them there. Entries the column already
     * lists are skipped.
     *
     * @param {number} depth - The level index.
     * @param {HierarchyEntry[]} entries - The entries to add.
     * @returns {void} This function does not return a value.
     */
    function addEntriesToLevel(depth: number, entries: HierarchyEntry[]): void {
      const level: Level | undefined = levels.value[depth];

      if (!level) {
        return;
      }

      const listed = new Set<string>(level.entries.map((e: HierarchyEntry) => e.node.properties.uuid));
      const added: HierarchyEntry[] = entries.filter((e: HierarchyEntry) => !listed.has(e.node.properties.uuid));

      if (level.state.pagination) {
        level.state.pagination.totalRecords += added.length;
      }

      level.entries = [...added, ...level.entries];
    }

    /**
     * Applies a column's selection: none -> focus on the parent, one -> single selection, more -> multiselection.
     * A multiselection closes the columns right of it, like Finder; a single item that is already in the path keeps
     * its columns.
     *
     * @param {number} depth - The level index.
     * @param {HierarchyNode[]} items - The selected items.
     * @param {HierarchyNode | null} anchor - Where the next range selection starts.
     * @param {HierarchyNode[]} baseItems - The selection a range is added to.
     * @returns {void} This function does not return a value.
     */
    function applySelection(
      depth: number,
      items: HierarchyNode[],
      anchor: HierarchyNode | null,
      baseItems: HierarchyNode[],
    ): void {
      const parentPath: HierarchyPath = path.value.slice(0, depth);
      const pathItemUuid: string | undefined = path.value[depth]?.properties.uuid;

      let newPath: HierarchyPath;

      if (items.length !== 1) {
        newPath = parentPath;
      } else if (items[0].properties.uuid === pathItemUuid) {
        newPath = path.value;
      } else {
        newPath = [...parentPath, items[0]];
      }

      if (items.length > 1 && anchor) {
        multiSelection.value = { depth, items, anchor, baseItems };
      } else {
        multiSelection.value = null;
      }

      if (newPath === path.value) {
        // The watcher does not run for an unchanged path, but the focus pane has to follow the selection
        void loadFocus();
      } else {
        path.value = newPath;
      }
    }

    /**
     * Ends the multiselection; nothing is selected in its column and the column's parent is focused.
     *
     * @returns {void} This function does not return a value.
     */
    function clearMultiSelection(): void {
      if (!multiSelection.value) {
        return;
      }

      multiSelection.value = null;

      void loadFocus();
    }

    /**
     * Clears the selection, collapsing the view back to the root listing.
     *
     * @returns {void} This function does not return a value.
     */
    function clearSelection(): void {
      updatePath([]);
    }

    /**
     * Unselects everything in a column and closes the columns right of it; the focus moves to the column's parent.
     *
     * @param {number} depth - The level index to clear from.
     * @returns {void} This function does not return a value.
     */
    function clearSelectionFrom(depth: number): void {
      // A multiselection is always in the last column, where the path has no item
      if (path.value.length <= depth && !multiSelection.value) {
        return;
      }

      updatePath(path.value.slice(0, depth));
    }

    /**
     * The query a freshly built level starts with: everything, unsorted-by-default, unfiltered.
     *
     * The node types are read on every call rather than once at store creation, because the config
     * is fetched asynchronously and this store may be created before it arrives — an early read
     * would bake in an empty list and leave the first column listing nothing.
     *
     * @returns {LevelQuery} A fresh default query. Never shared between levels.
     */
    function createDefaultQuery(): LevelQuery {
      return {
        filters: [
          { target: { kind: "distinct" }, operator: "and", conditions: [{ comparator: "contains", value: "" }] },
          {
            target: { kind: "classifier" },
            operator: "and",
            conditions: [{ comparator: "in", value: getHierarchyClassifierRefs() }],
          },
        ],
        sort: { target: { kind: "distinct" }, order: "asc" },
      };
    }

    /**
     * The fetch state of a level that has not been fetched yet.
     *
     * Called when a new level is created or an existing one is cleared in {@linkcode updateLevels}.
     *
     *
     * @returns {LevelState} A fresh, empty state. Never shared between levels.
     */
    function createEmptyState(): LevelState {
      return { cursor: null, pagination: null, isLoading: false, initialized: false };
    }

    /**
     * Create the query a level starts on by combining the default query with an optional filter preset if the
     * hierarchy root is of kind `smartView`.
     *
     * The first column under a `smartView` root starts on that view's stored preset; every other level
     * starts unfiltered. This is the place where the decision of "no filtering" is made — for smart views, it means "reset back
     * to the preset", while for other roots it means "apply default filtering".
     *
     * @param {number} index - The level the query is for.
     * @returns {LevelQuery} A fresh query
     */
    function createQueryForLevel(index: number): LevelQuery {
      const defaults: LevelQuery = createDefaultQuery();

      if (index !== 0 || root.value.kind !== "smartView") {
        return defaults;
      }

      const preset: FilterSpec | null = getSmartViewFilters(root.value.uuid);

      if (!preset?.length) {
        return defaults;
      }

      // Important: A preset outlives the config it was written against - If the config changes, the preset
      // might be stale/invalid. This is a safe guard to only apply rules that are still valid: properties the model
      // still has, node types it still knows (the server ignores unknown ones too).
      const validProperties = new Set<string>(getAllCollectionAttributes().map((entry) => entry.attribute.name));
      const validClassifiers = new Set<string>(getHierarchyClassifierRefs());

      const filters: FilterSpec = preset
        .filter((rule: FilterRule) => rule.target.kind !== "property" || validProperties.has(rule.target.field))
        .map((rule: FilterRule) =>
          rule.target.kind === "classifier"
            ? {
                ...rule,
                conditions: rule.conditions.map((condition) => ({
                  ...condition,
                  value: (condition.value as string[]).filter((ref) => validClassifiers.has(ref)),
                })),
              }
            : rule,
        );

      return { ...defaults, filters };
    }

    /**
     * Fetches the focus-pane data for a hierarchy item. A Collection loads its node and the graph of its annotations,
     * with the Collection added as their carrier; a Content loads its node and the annotations its text preview is built from.
     *
     * @param {HierarchyNode} item - The item to focus.
     * @param {AbortSignal} signal - Aborts the requests.
     * @returns {Promise<FocusData>} The focus data for the pane.
     */
    async function fetchFocusData(item: HierarchyNode, signal: AbortSignal): Promise<FocusData> {
      const uuid: string = item.properties.uuid;

      if (getBaseNodeLabel(getModelContext(), item) === "Collection") {
        const [collection, graph] = await Promise.all([
          api.getCollection(uuid, signal),
          api.getAnnotationGraph(uuid, {}, signal),
        ]);

        addExistingNode(graph, toGraphNode(getModelContext(), cloneDeep(collection)));

        return {
          kind: "collection",
          collection,
          graph,
        };
      }

      const [content, annotations] = await Promise.all([
        api.getContent(uuid, signal),
        api.getAnnotations(uuid, { shapes: getTextPreviewShapeRefs() }, signal),
      ]);

      return {
        kind: "content",
        content,
        annotations,
      };
    }

    /**
     * Finds the hierarchy entries of a node by its UUID, in all columns (levels).
     *
     * @param {string} uuid The UUID of the node.
     * @returns {HierarchyEntry[]} The entries, empty if the node is in no column.
     */
    function findEntriesInHierarchy(uuid: string): HierarchyEntry[] {
      return levels.value.flatMap((level) => level.entries.filter((e) => e.node.properties.uuid === uuid));
    }

    /**
     * Where a range selection in a column starts: its multiselection's anchor, or else its active item.
     *
     * @param {number} depth - The level index.
     * @returns {HierarchyNode | null} The anchor, or null if nothing is selected.
     */
    function getColumnAnchor(depth: number): HierarchyNode | null {
      if (multiSelection.value?.depth === depth) {
        return multiSelection.value.anchor;
      }

      return levels.value[depth]?.activeItem ?? null;
    }

    /**
     * The items selected in a column: its multiselection, or else its active item.
     *
     * @param {number} depth - The level index.
     * @returns {HierarchyNode[]} The selected items, possibly empty.
     */
    function getColumnSelection(depth: number): HierarchyNode[] {
      if (multiSelection.value?.depth === depth) {
        return multiSelection.value.items;
      }

      const activeItem: HierarchyNode | null = levels.value[depth]?.activeItem ?? null;

      return activeItem ? [activeItem] : [];
    }

    /**
     * Builds the initial levels for the current root when nothing has been selected yet.
     *
     * Called by the hierarchy view on mount. Existing levels are kept, e.g. those of a deep link.
     *
     * @returns {void} This function does not return a value.
     */
    function initialize(): void {
      if (levels.value.length === 0) {
        updateLevels();
      }
    }

    /**
     * Loads the focus pane data for the last path item. Nothing is loaded for an empty path or a multiselection. A failed
     * load clears the focus and shows the error. A newer load aborts a running one. Waits for pending saves first, so it
     * doesn't read a value that is still being saved.
     *
     * @returns {Promise<void>} Resolves when the focus is set or the load was aborted.
     */
    async function loadFocus(): Promise<void> {
      focusController?.abort();
      focusController = new AbortController();

      const { signal } = focusController;

      if (path.value.length === 0 || multiSelection.value) {
        focus.value = null;
        isFetchingFocus.value = false;

        return;
      }

      const item: HierarchyNode = path.value[path.value.length - 1];

      isFetchingFocus.value = true;

      await until(hasPendingUpdates).toBe(false);

      if (signal.aborted) {
        return;
      }

      let focusData: FocusData | null;

      try {
        focusData = await fetchFocusData(item, signal);
      } catch (error: unknown) {
        if (signal.aborted) {
          return;
        }

        console.error("Error loading the focus:", error);
        focusData = null;

        addToastMessage({
          severity: "error",
          summary: "Element not loaded",
          detail: getErrorMessage(error, "The selected element could not be loaded."),
          life: 8000,
        });
      }

      if (signal.aborted) {
        return;
      }

      focus.value = focusData;
      isFetchingFocus.value = false;
    }

    /**
     * Removes items from a column without refetching (after a move or delete). Cuts the path there if it ran through one
     * of them or the multiselection is there.
     *
     * @param {number} depth - The level index.
     * @param {string[]} uuids - The UUIDs of the items to remove.
     * @returns {void} This function does not return a value.
     */
    function removeFromLevel(depth: number, uuids: string[]): void {
      const level: Level | undefined = levels.value[depth];

      if (!level) {
        return;
      }

      const pathItemUuid: string | undefined = path.value[depth]?.properties.uuid;

      const removable = new Set<string>(uuids);
      const remaining: HierarchyEntry[] = level.entries.filter((e: HierarchyEntry) => !removable.has(e.node.properties.uuid));

      if (level.state.pagination) {
        level.state.pagination.totalRecords = Math.max(
          0,
          level.state.pagination.totalRecords - (level.entries.length - remaining.length),
        );
      }

      level.entries = remaining;

      if (multiSelection.value?.depth === depth || (pathItemUuid && removable.has(pathItemUuid))) {
        updatePath(path.value.slice(0, depth));
      }
    }

    /**
     * Resets one level's filters and sort back to what it started on. Under a smart-view root that is
     * the view's preset for the first column, not an unfiltered listing — see
     * {@linkcode createQueryForLevel}.
     *
     * @param {number} index - The level to reset.
     * @returns {void} This function does not return a value.
     */
    function resetQuery(index: number): void {
      const level: Level | undefined = levels.value[index];

      if (level) {
        level.query = createQueryForLevel(index);
      }
    }

    /**
     * Selects all loaded entries of a column. Does nothing while the column reloads, since it still lists the entries
     * of the previous query.
     *
     * @param {number} depth - The level index.
     * @returns {void} This function does not return a value.
     */
    function selectAll(depth: number): void {
      const level: Level | undefined = levels.value[depth];

      if (!level || (level.state.isLoading && level.state.cursor === null)) {
        return;
      }

      const items: HierarchyNode[] = level.entries.map((e: HierarchyEntry) => e.node);

      if (items.length === 0) {
        return;
      }

      const anchor: HierarchyNode | null = getColumnAnchor(depth);
      const anchorIsListed: boolean = items.some((i: HierarchyNode) => i.properties.uuid === anchor?.properties.uuid);

      applySelection(depth, items, anchorIsListed ? anchor : items[0], items);
    }

    /**
     * Selects an item at a given depth, dropping everything selected below it. The item is passed in
     * whole because the caller (e.g. {@linkcode HierarchyColumn}) already holds it.
     *
     * @param {HierarchyNode} item - The item that was selected.
     * @param {number} depth - The depth the item sits at (the level index it was selected in).
     * @returns {void} This function does not return a value.
     */
    function selectItem(item: HierarchyNode, depth: number): void {
      updatePath([...path.value.slice(0, depth), item]);
    }

    /**
     * Selects from the anchor to the clicked item (Shift + click), added to the selection from when the anchor
     * was set, so a new range replaces the previous one. Falls back to a plain click without an anchor, and to
     * a toggle if the anchor is not loaded.
     *
     * @param {HierarchyNode} item - The clicked item.
     * @param {number} depth - The level index.
     * @returns {void} This function does not return a value.
     */
    function selectRange(item: HierarchyNode, depth: number): void {
      const anchor: HierarchyNode | null = getColumnAnchor(depth);

      if (!anchor) {
        selectItem(item, depth);
        return;
      }

      const entries: HierarchyEntry[] = levels.value[depth]?.entries ?? [];
      const anchorIndex: number = entries.findIndex((e: HierarchyEntry) => e.node.properties.uuid === anchor.properties.uuid);
      const targetIndex: number = entries.findIndex((e: HierarchyEntry) => e.node.properties.uuid === item.properties.uuid);

      if (anchorIndex === -1 || targetIndex === -1) {
        toggleItem(item, depth);
        return;
      }

      const range: HierarchyNode[] = entries
        .slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
        .map((e: HierarchyEntry) => e.node);

      const baseItems: HierarchyNode[] = multiSelection.value?.depth === depth ? multiSelection.value.baseItems : [];
      const baseUuids = new Set<string>(baseItems.map((base: HierarchyNode) => base.properties.uuid));
      const items: HierarchyNode[] = [
        ...baseItems,
        ...range.filter((rangeItem: HierarchyNode) => !baseUuids.has(rangeItem.properties.uuid)),
      ];

      applySelection(depth, items, anchor, baseItems);
    }

    /**
     * Shows a changed number of parents of a node (after a move or link) everywhere it is held: in the columns, the
     * path, the multiselection and the focus pane.
     *
     * @param {string} uuid - The node's uuid.
     * @param {number} parentCount - Its number of parents.
     * @returns {void} This function does not return a value.
     */
    function setParentCount(uuid: string, parentCount: number): void {
      const focusNode: HierarchyNode | undefined =
        focus.value?.kind === "collection" ? focus.value.collection : focus.value?.content;
      const nodes: HierarchyNode[] = [
        ...findEntriesInHierarchy(uuid).map((entry: HierarchyEntry) => entry.node),
        ...path.value,
        ...(multiSelection.value?.items ?? []),
        ...(focusNode ? [focusNode] : []),
      ];

      for (const node of nodes) {
        if (node.properties.uuid === uuid) {
          node.meta = { ...node.meta, parentCount };
        }
      }
    }

    /**
     * Switches the listing to another root (the database hierarchy or a tag) and
     * clears the current selection.
     *
     * @param {HierarchyRoot} newRoot - The root to display.
     * @returns {void} This function does not return a value.
     */
    function setRoot(newRoot: HierarchyRoot): void {
      root.value = newRoot;
      multiSelection.value = null;
      path.value = [];
      levels.value = [];

      // `path` may already have been empty, in which case the watcher does not fire
      updateLevels();
    }

    /**
     * Adds an item to its column's selection or removes it (Cmd/Ctrl + click). An added item becomes the anchor.
     *
     * @param {HierarchyNode} item - The clicked item.
     * @param {number} depth - The level index.
     * @returns {void} This function does not return a value.
     */
    function toggleItem(item: HierarchyNode, depth: number): void {
      const uuid: string = item.properties.uuid;
      const current: HierarchyNode[] = getColumnSelection(depth);
      const isSelected: boolean = current.some((selected: HierarchyNode) => selected.properties.uuid === uuid);

      if (isSelected) {
        const remaining: HierarchyNode[] = current.filter((selected: HierarchyNode) => selected.properties.uuid !== uuid);

        applySelection(depth, remaining, remaining[remaining.length - 1] ?? null, remaining);
      } else {
        const items: HierarchyNode[] = [...current, item];

        applySelection(depth, items, item, items);
      }
    }

    /**
     * Rebuilds the column levels from the current path.
     *
     * There is one "selection" level per path element (each showing its parent's children and
     * highlighting the selected item), plus a trailing "child" column showing the children of the
     * focused item — but **only when that item is a Collection**. A Content is a leaf, so no child
     * column is appended. The trailing column is reused (not refetched) when it already shows the
     * children of the same parent (e.g. on breadcrumb navigation or when the path is truncated).
     *
     * A newly built level starts on {@linkcode createDefaultQuery}: navigating to a different parent
     * clears that column's filters, rather than carrying over a filter typed while looking at a
     * different set of nodes. Only the reused trailing column keeps its query.
     *
     * @returns {void} This function does not return a value.
     */
    function updateLevels(): void {
      const newPathLength: number = path.value.length;
      const lastItem: HierarchyNode | null = path.value[newPathLength - 1] ?? null;

      // Empty path (root) behaves like a collection: it still gets a top-level child column
      const lastItemCanHaveChildren: boolean = lastItem ? getBaseNodeLabel(getModelContext(), lastItem) === "Collection" : true;

      // Column that would show the focused item's children — captured before resizing, for reuse
      const currentChildColumn: Level | undefined = levels.value[newPathLength];

      if (levels.value.length > newPathLength) {
        // Slice to match new path length
        levels.value = levels.value.slice(0, newPathLength);
      } else if (newPathLength > levels.value.length) {
        // Fill up with empty selection levels
        const diff: number = newPathLength - levels.value.length;

        for (let i = 0; i < diff; i++) {
          levels.value.push({
            entries: [],
            activeItem: null,
            parentUuid: null,
            query: createQueryForLevel(levels.value.length),
            state: createEmptyState(),
          });
        }
      }

      // Set activeItem + parentUuid of each selection level. Level 0 has no parent: what it lists is
      // decided by `root`, not by a parent uuid.
      levels.value.forEach((level: Level, index: number) => {
        level.activeItem = path.value[index];
        level.parentUuid = levels.value[index - 1]?.activeItem?.properties.uuid ?? null;
      });

      // A focused Content is a leaf — no child column to append
      if (!lastItemCanHaveChildren) {
        return;
      }

      const childParentUuid: string | null = levels.value[levels.value.length - 1]?.activeItem?.properties.uuid ?? null;
      const canReuse: boolean = !!currentChildColumn && currentChildColumn.parentUuid === childParentUuid;

      if (canReuse) {
        // The spread carries `query` and `state` over by reference, which is what a reused column
        // wants: it is not refetched, so its entries still match the filter it is showing.
        levels.value.push({ ...currentChildColumn, activeItem: null });
      } else {
        levels.value.push({
          entries: [],
          activeItem: null,
          parentUuid: childParentUuid,
          query: createQueryForLevel(levels.value.length),
          state: createEmptyState(),
        });
      }
    }

    /**
     * Sets the whole active path (root first, focused item last). Levels and focus follow from it.
     *
     * @param {HierarchyPath} newPath The active path.
     * @returns {void} This function does not return a value.
     */
    function updatePath(newPath: HierarchyPath): void {
      multiSelection.value = null;
      path.value = newPath;
    }

    // `path` is the single source of truth: levels and focus are derived from it, so every way of
    // changing the path (item click, breadcrumb, history back/forward, deep-link seed) lands here.
    watch(path, async () => {
      updateLevels();

      await loadFocus();
    });

    return {
      hasPendingUpdates,
      isFetchingFocus: readonly(isFetchingFocus),
      levels,
      multiSelection: currentMultiSelection,
      path,
      pendingUpdates,
      focus,
      root: readonly(root),
      selectedUuids,
      addEntriesToLevel,
      clearMultiSelection,
      clearSelection,
      clearSelectionFrom,
      createDefaultQuery,
      findEntriesInHierarchy,
      initialize,
      removeFromLevel,
      resetQuery,
      selectAll,
      selectItem,
      selectRange,
      setParentCount,
      setRoot,
      toggleItem,
      updatePath,
    };
  });
}

export function useHierarchyStore(): NonNullable<ReturnType<typeof createStore>> {
  if (!store) {
    const created = createStore();

    if (!created) {
      throw new Error("Failed to create hierarchy store");
    }

    store = created;
  }

  return store;
}
