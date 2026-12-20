<script setup lang="ts">
import { InputText, Button, SplitButton, useDialog } from "primevue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { useHierarchyStore } from "../store/hierarchy";
import HierarchyItem from "./HierarchyItem.vue";
import { MenuItem } from "primevue/menuitem";
import {
  FilterRule,
  FilterSpec,
  FilterTarget,
  HierarchyEntry,
  HierarchyScope,
  HierarchyNode,
  IconSpec,
  Level,
  LevelState,
  NodeTypeOption,
  SelectionModifiers,
  ModelContext,
  ModelAttribute,
} from "../models/types";
import { targetKey } from "../config/filters";
import { BASE_NODE_REF } from "../config/ramen";
import { useTagsStore } from "../store/tags";
import { useSmartViewsStore } from "../store/smartViews";
import { useConfigStore } from "../store/config";
import FilterableMenu from "./FilterableMenu.vue";
import FilterPopover from "./FilterPopover.vue";
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch, WritableComputedRef } from "vue";
import { useAppStore } from "../store/app";
import { until, useDebounceFn, useEventListener, useInfiniteScroll } from "@vueuse/core";
import { useIsScrolling } from "../composables/useIsScrolling";
import { useHotkey } from "@tanstack/vue-hotkeys";
import { useHierarchyChildren } from "../composables/useHierarchyChildren";
import { FETCH_DELAY } from "../config/constants";
import CreateCollectionModal from "./CreateCollectionModal.vue";
import CreateContentModal from "./CreateContentModal.vue";
import { resolveNodeIcon } from "../config/icons.ts";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import { FIXED_FOOTER_MODAL_PROPS } from "../config/modals.ts";
import LoadingSpinner from "./LoadingSpinner.vue";
import { canBePartOf, getAttributeConfig, getClassifierRef, isList } from "../utils/helper/modelHelper";
import { SYSTEM_ATTRIBUTE_DISPLAY, SYSTEM_ATTRIBUTES } from "../config/systemAttributes";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { getElementFromPointWithoutHoneypot } from "@atlaskit/pragmatic-drag-and-drop/get-element-from-point-without-honey-pot";
import type { Input } from "@atlaskit/pragmatic-drag-and-drop/types";
import { getDropMode, HierarchyDropMode, isHierarchyDrag, useHierarchyDragDrop } from "../composables/useHierarchyDragDrop";
import { HierarchyMoveTarget, isSameMoveTarget } from "../utils/helper/hierarchyMove";

/**
 * Extends the PrimeVue `MenuItem` interface to allow for more flexible icon specifications.
 *
 * `icon` is either a plain icon class (`"icon-folder"`) for icons chosen in code, or an {@link IconSpec}
 * for node icons, which can come from project configuration.
 */
interface NodeMenuItem extends Omit<MenuItem, "icon" | "items"> {
  icon?: string | IconSpec;
  items?: NodeMenuItem[];
}

const props = defineProps<{
  index: number;
  parentUuid: string | null;
}>();

const dialog: ReturnType<typeof useDialog> = useDialog();

const { openModals, addToastMessage, createModalInstance, destroyModalInstance } = useAppStore();
const { getAllCollectionAttributes, getHierarchyClassifierRefs, getNodeTypeOptions, getModelContext } = useConfigStore();
const { levels, root, multiSelection, path, selectedUuids, clearSelectionFrom, resetQuery, selectItem, selectRange, toggleItem } =
  useHierarchyStore();
const { getTagEntryUuids } = useTagsStore();
const { getSmartViewScope } = useSmartViewsStore();
const { pendingMove, canDropOn, dropOn } = useHierarchyDragDrop();

/** Derived state from the store. Shorthand since multiple use cases in the component */
const state = computed<LevelState>(() => levels.value[props.index]?.state);

/** Filters of this column. */
const filters: WritableComputedRef<FilterSpec> = computed({
  get: () => levels.value[props.index]?.query.filters ?? [],
  set: (value: FilterSpec) => {
    if (levels.value[props.index]) {
      levels.value[props.index].query.filters = value;
    }
  },
});

/**
 * The rule representing the distinct property search (`label` for Collections, `text` for Content).
 * Used to access the nested state direcly via a searchbox component.
 */
const searchRule = computed<FilterRule | undefined>(() =>
  filters.value.find((rule: FilterRule) => rule.target.kind === "distinct"),
);

/**
 * The search input for the search rule. Bound to the component's state.
 */
const searchInput: WritableComputedRef<string> = computed({
  get: () => (searchRule.value?.conditions[0]?.value as string) ?? "",
  set: (value: string) => {
    if (searchRule.value?.conditions[0]) {
      searchRule.value.conditions[0].value = value;
    }
  },
});

const addMenu = useTemplateRef<InstanceType<typeof FilterableMenu>>("add-menu");
const filterPopover = useTemplateRef<InstanceType<typeof FilterPopover>>("filter-popover");
const sortButton = useTemplateRef<{ $el: HTMLElement }>("sort-button");

/** The parent of new nodes: the active item of the previous column, always a Collection (Contents have no columns) */
const parentCollection = computed<HierarchyNode | null>(() =>
  props.index > 0 ? (levels.value[props.index - 1]?.activeItem ?? null) : null,
);

/** Classifier ref of the parent Collection; `null` at the top level or if it can't be resolved */
const parentClassifierRef = computed<string | null>(() =>
  parentCollection.value ? getClassifierRef(getModelContext(), parentCollection.value) : null,
);

/**
 * The "+" menu: the Collection and Content types the model allows in the parent Collection, at the top level the types
 * that don't require a parent. Groups without allowed types are left out.
 */
const addMenuItems = computed<NodeMenuItem[]>(() => {
  const partOfRef: string | null = parentClassifierRef.value;
  const groups: { kind: "Collection" | "Content"; baseNodeRef: string }[] = [
    { kind: "Collection", baseNodeRef: BASE_NODE_REF.Collection },
    { kind: "Content", baseNodeRef: BASE_NODE_REF.Content },
  ];

  return groups
    .map(({ kind, baseNodeRef }) => ({
      icon: resolveNodeIcon({ classifierRef: baseNodeRef, nodeLabels: [] }),
      items: getNodeTypeOptions(baseNodeRef, partOfRef)
        .filter((nodeType) => parentCollection.value !== null || canBePartOf(getModelContext(), nodeType.classifierRef, null))
        .map((nodeType) => ({
          label: nodeType.name,
          icon: resolveNodeIcon(nodeType),
          command: () => openCreateModal(kind, nodeType),
        })),
    }))
    .filter((group) => group.items.length > 0);
});

/** Classifier refs of all node types the hierarchy lists */
const allClassifierRefs: string[] = getHierarchyClassifierRefs();

/**
 * Whether anything in the filter popover currently narrows the listing.
 */
const hasActiveFilters = computed<boolean>(() => {
  const selectedTypes: string[] = (filters.value.find((rule: FilterRule) => rule.target.kind === "classifier")?.conditions[0]
    ?.value ?? []) as string[];

  if (allClassifierRefs.some((ref) => !selectedTypes.includes(ref))) {
    return true;
  }

  for (const rule of filters.value) {
    if (rule.target.kind === "property" && rule.conditions.length > 0) {
      return true;
    }

    if (rule.target.kind === "distinct" && rule.conditions[0]?.value !== "") {
      return true;
    }
  }

  return false;
});

const column = useTemplateRef<HTMLDivElement>("column");
const scrollPane = useTemplateRef<HTMLDivElement>("scroll-pane");
const contentWrapper = useTemplateRef<HTMLDivElement>("content-wrapper");
const resizer = useTemplateRef<HTMLDivElement>("resizer");

// The store-owned entries array for this column is the fetch sink - shared, reachable by the focus pane
// and the children composable. Needed to allow the composable working on the
// reactive data itself since it can not reach to the store itself (too many moving parts)
const entries: WritableComputedRef<HierarchyEntry[]> = computed({
  get: () => levels.value[props.index]?.entries ?? [],
  set: (value: HierarchyEntry[]) => {
    if (levels.value[props.index]) {
      levels.value[props.index].entries = value;
    }
  },
});

const isLoading = computed<boolean>(() => state.value.isLoading);

/**
 * Whether a first page fetch is in flight - either because the column is loading for the first time
 * or because the query changed and the data need to be re-assembled.
 */
const isReloading = computed<boolean>(() => state.value.isLoading && state.value.cursor === null);

/**
 * Which set of nodes this column lists (db hierarchy, tags, smart views etc.). Only the first column depends on the active
 * root — every column below it always shows the `PART_OF` children of the item selected in the previous one.
 */
const scope = computed<HierarchyScope>(() => {
  if (props.parentUuid) {
    return { kind: "children", parentUuid: props.parentUuid };
  }

  if (props.index === 0 && root.value.kind === "tag") {
    return { kind: "uuids", uuids: getTagEntryUuids(root.value.uuid) };
  }

  if (props.index === 0 && root.value.kind === "smartView") {
    return getSmartViewScope(root.value.uuid) ?? { kind: "all" };
  }

  return { kind: "top" };
});

/** Creating a node inside a tag listing or a smart view with accumulated nodes across the database should not be allowed.
 * There is no place to put it in the database and no reliable validation possible */
const canCreateNodes = computed<boolean>(() => scope.value.kind === "top" || scope.value.kind === "children");

/** Moving items out of or into this column needs a place in the database, like creating. Not while the listing is stale. */
const canMoveItems = computed<boolean>(() => canCreateNodes.value && !isReloading.value);

/**
 * What a drop of the hierarchy items dragged over this column (not over one of its Collections) would do, `null` if
 * none are or it doesn't accept them
 */
const dropMode = shallowRef<HierarchyDropMode | null>(null);

/** Whether a move into this column is being saved */
const isSaving = computed<boolean>(() => !!pendingMove.value && isSameMoveTarget(pendingMove.value.target, getMoveTarget()));

// Getters, not the objects themselves: `updateLevels` replaces the whole level on navigation, and a
// captured reference would keep sending the previous level's query (the column is reused by index,
// not remounted).
const { hasMore, fetchFirstPage, fetchNextPage, createEntryFromNode } = useHierarchyChildren(scope, entries, state, {
  filters: () => levels.value[props.index].query.filters,
  sort: () => levels.value[props.index].query.sort,
});

// The column background is a drop target for its parent, also over a Content. Not over a Collection: one that refuses
// the items blocks the drop instead of passing it on to the column.
watch([contentWrapper, scrollPane], ([wrapperElement, scrollElement], _, onCleanup) => {
  if (!wrapperElement || !scrollElement) {
    return;
  }

  onCleanup(
    combine(
      dropTargetForElements({
        element: wrapperElement,
        canDrop: ({ source, input }) =>
          isHierarchyDrag(source.data) &&
          canMoveItems.value &&
          !isOverCollection(input) &&
          canDropOn(source.data, getMoveTarget(), getDropMode(input)),
        getDropEffect: ({ input }) => getDropMode(input),
        onDragEnter: ({ location }) => {
          dropMode.value = getDropMode(location.current.input);
        },
        onDrag: ({ location }) => {
          dropMode.value = getDropMode(location.current.input);
        },
        onDragLeave: () => {
          dropMode.value = null;
        },
        onDrop: ({ source, location }) => {
          dropMode.value = null;

          if (isHierarchyDrag(source.data)) {
            void dropOn(source.data, getMoveTarget(), getDropMode(location.current.input));
          }
        },
      }),
      autoScrollForElements({ element: scrollElement, canScroll: ({ source }) => isHierarchyDrag(source.data) }),
    ),
  );
});

useEventListener(resizer, "mousedown", startResize);
useEventListener(window, "mouseup", endResize);

// The keys act like the matching clicks. Not while a modal is open or the listing is stale.
const navigationHotkeyOptions = {
  target: scrollPane,
  enabled: (): boolean => openModals.value.length === 0 && !isReloading.value,
};

useHotkey("ArrowDown", () => void moveCursor(1, false), navigationHotkeyOptions);
useHotkey("ArrowUp", () => void moveCursor(-1, false), navigationHotkeyOptions);
useHotkey("Shift+ArrowDown", () => void moveCursor(1, true), navigationHotkeyOptions);
useHotkey("Shift+ArrowUp", () => void moveCursor(-1, true), navigationHotkeyOptions);
useHotkey("ArrowRight", () => enterChildColumn(), navigationHotkeyOptions);
useHotkey("ArrowLeft", () => returnToParentColumn(), navigationHotkeyOptions);
useHotkey("Enter", () => selectCursorItem(), navigationHotkeyOptions);
useHotkey("Space", () => selectCursorItem(), navigationHotkeyOptions);

useInfiniteScroll(scrollPane, fetchNextPage, {
  distance: 25,
  canLoadMore: () => hasMore.value && !isLoading.value,
});

const isScrolling = useIsScrolling(scrollPane);

// A changed first-column listing (e.g. tag removed under a tag root) clears the selection like a filter change.
// Not on the initial run (remount keeps the selection), not for deeper columns (their scope changes by navigation).
// The root is watched too: two smart views can share a scope but differ in their filter preset.
watch(
  [scope, root],
  ([newScope, newRoot], [oldScope, oldRoot]): Promise<void> | undefined => {
    // Recomputed without an actual change (e.g. another tag was edited)
    if (oldScope && newRoot === oldRoot && JSON.stringify(newScope) === JSON.stringify(oldScope)) {
      return;
    }

    if (oldScope && props.index === 0) {
      clearSelectionFrom(props.index);
    }

    return fetchFirstPage();
  },
  { immediate: true },
);

const debouncedRefetchAfterQueryChange = useDebounceFn(() => refetchAfterQueryChange(), FETCH_DELAY);

/** Whether this column holds the multiselection. */
const hasMultiSelection = computed<boolean>(() => multiSelection.value?.depth === props.index);

/**
 * Whether this column holds the focused item (the last path item) while nothing is multiselected. Based on `path`
 * rather than `focus`, since the focus loads asynchronously and the highlight would lag behind.
 */
const holdsFocusedItem = computed<boolean>(() => !multiSelection.value && path.value.length - 1 === props.index);

/** UUID of the focused item if this column holds it, see {@linkcode holdsFocusedItem}. Clicking it again does nothing. */
const focusedUuid = computed<string | null>(() =>
  holdsFocusedItem.value ? (path.value[path.value.length - 1]?.properties.uuid ?? null) : null,
);

/** The item the keys act on. The list keeps the focus and points to it via `aria-activedescendant`. */
const cursorUuid = ref<string | null>(null);

/** Whether the user works inside the list. Hides its focus ring, which only marks a list reached by Tab. */
const isNavigating = ref<boolean>(false);

/**
 * Refetches the listing after a filter, search or sort change. The selection in this column is dropped first
 * (closing the columns right of it and unfocusing the pane).
 *
 * @returns {Promise<void>} Resolves when the first page is loaded.
 */
async function refetchAfterQueryChange(): Promise<void> {
  clearSelectionFrom(props.index);

  await fetchFirstPage();
}

// PrimeVue's `pt` option does not reliably reach the SplitButton's internal dropdown/main buttons,
// so the width is set on the DOM node directly.
onMounted(() => {
  const dropdownButton: HTMLButtonElement | null = sortButton.value?.$el.querySelector(".p-splitbutton-dropdown") ?? null;

  if (dropdownButton) {
    dropdownButton.style.width = "15px";
    dropdownButton.style.padding = "1px";
  }
});

/**
 * Opens the modal for creating a Collection or Content of the given type in this column.
 *
 * @param {"Collection" | "Content"} kind - Which modal to open.
 * @param {NodeTypeOption} nodeType - The type of the new node.
 * @returns {void} This function does not return any value.
 */
function openCreateModal(kind: "Collection" | "Content", nodeType: NodeTypeOption): void {
  const modalComponent = kind === "Collection" ? CreateCollectionModal : CreateContentModal;

  const instance: DynamicDialogInstance = dialog.open(modalComponent, {
    props: {
      ...FIXED_FOOTER_MODAL_PROPS,
      header: `Create ${nodeType.name}`,
      style: { width: "420px" },
    },
    data: { parentCollection: parentCollection.value, nodeType },
    emits: {
      onSuccess: async (created: HierarchyNode) => {
        if (!created) {
          return;
        }

        // Add to top of list (should be visible directly) and focus it
        entries.value.unshift(createEntryFromNode(created));
        selectItem(created, props.index);

        addToastMessage({ severity: "success", summary: "Operation successful", detail: "", life: 2000 });

        await scrollElementIntoView(created.properties.uuid);
      },
    },
    onClose: () => destroyModalInstance(instance),
  });

  createModalInstance(instance);
}

async function scrollElementIntoView(uuid: string) {
  await nextTick();

  const el: HTMLDivElement | null = document.querySelector(`[data-node-uuid="${uuid}"]`);

  if (el) {
    el.scrollIntoView({ behavior: "smooth" });
  }
}

/**
 * Opens the "+" menu, or the create modal directly if only one node type can be created.
 *
 * @param {Event} event - The click that triggered it, used by the menu to position itself.
 * @returns {void} This function does not return any value.
 */
function handleAddClick(event: Event): void {
  const options: NodeMenuItem[] = addMenuItems.value.flatMap((group) => group.items ?? []);

  if (options.length === 1) {
    options[0].command?.({ originalEvent: event, item: options[0] as MenuItem });
  } else {
    addMenu.value?.toggle(event);
  }
}

/**
 * Opens/closes the filter popover.
 *
 * @param {Event} event - The click that triggered it, used by the popover to position itself.
 * @returns {void} This function does not return a value.
 */
function toggleFilterPopover(event: Event): void {
  filterPopover.value?.toggle(event);
}

/**
 * Resets this column back to an unfiltered listing. The defaults come from the store, so "no
 * filtering" means the same thing here as it does for a freshly built level.
 *
 * @returns {void} This function does not return a value.
 */
async function handleClearFilters(): Promise<void> {
  resetQuery(props.index);

  await refetchAfterQueryChange();
}

/**
 * Apply filters to the current column and refetch the first page.
 *
 * @param {FilterSpec} updatedFilters - The filters to apply.
 * @returns {void} This function does not return a value.
 */
async function handleApplyFilters(updatedFilters: FilterSpec): Promise<void> {
  levels.value[props.index].query.filters = updatedFilters;

  await refetchAfterQueryChange();
}

async function handleChangeSortOrderClick(): Promise<void> {
  const level: Level | undefined = levels.value[props.index];

  if (!level) {
    return;
  }

  level.query.sort = { ...level.query.sort, order: level.query.sort.order === "asc" ? "desc" : "asc" };

  await refetchAfterQueryChange();
}

/** A sort option; the main ones (alphabetically and the system attributes) have an icon */
interface SortTargetOption {
  label: string;
  value: string;
  icon?: string;
}

/**
 * The sort options: alphabetically and the mapped system attributes first, then the other properties by name. Each
 * name once, only of the types allowed under the parent, see getAllCollectionAttributes. Lists have no order.
 */
const sortTargetOptions = computed<{ main: SortTargetOption[]; others: SortTargetOption[] }>(() => {
  const context: ModelContext = getModelContext();
  const properties: ModelAttribute[] = getAllCollectionAttributes(parentClassifierRef.value).filter(
    (property) => !isList(property),
  );
  const systemOptions: SortTargetOption[] = SYSTEM_ATTRIBUTES.flatMap((role) =>
    properties
      .filter((property) => getAttributeConfig(context, property)?.system === role)
      .map((property) => ({ ...SYSTEM_ATTRIBUTE_DISPLAY[role], value: property.attribute.name })),
  );
  const others: SortTargetOption[] = properties
    .map((property) => property.attribute.name)
    .filter((name) => !systemOptions.some((option) => option.value === name))
    .toSorted((a: string, b: string) => a.localeCompare(b))
    .map((name: string) => ({ label: name, value: name }));

  return {
    main: [{ label: "Alphabetically", value: "distinct", icon: "icon-arrow-down-a-z" }, ...systemOptions],
    others,
  };
});

const sortTargetKey = computed<string>(() => targetKey(levels.value[props.index]?.query.sort.target ?? { kind: "distinct" }));

const sortMenuItems = computed<MenuItem[]>(() => {
  const toItem = (option: SortTargetOption): MenuItem => ({
    label: option.label,
    leadingIcon: option.icon,
    selected: sortTargetKey.value === option.value,
    title: option.value === "distinct" ? "Sort alphabetically" : `Sort by ${option.label}`,
    command: () => void handleSortTargetChange(option.value),
  });
  const { main, others } = sortTargetOptions.value;

  return [...main.map(toItem), ...(others.length > 0 ? [{ separator: true }, ...others.map(toItem)] : [])];
});

/**
 * Switches what this column is sorted by and refetches the first page.
 *
 * @param {string} key - The chosen option's value: "distinct", or a property name.
 * @returns {void} This function does not return a value.
 */
async function handleSortTargetChange(key: string): Promise<void> {
  const level: Level | undefined = levels.value[props.index];

  if (!level) {
    return;
  }

  const target: FilterTarget = key === "distinct" ? { kind: "distinct" } : { kind: "property", field: key };

  level.query.sort = { ...level.query.sort, target };

  await refetchAfterQueryChange();
}

/**
 * ArrowRight: selects the active item, else the first entry, of the cursor's child column, unless it is still loading.
 *
 * @returns {void} This function does not return a value.
 */
function enterChildColumn(): void {
  const childLevel: Level | undefined = levels.value[props.index + 1];

  if (
    !cursorUuid.value ||
    childLevel?.parentUuid !== cursorUuid.value ||
    (childLevel.state.isLoading && childLevel.state.cursor === null)
  ) {
    return;
  }

  const target: HierarchyNode | undefined = childLevel.activeItem ?? childLevel.entries[0]?.node;

  if (!target) {
    return;
  }

  selectItem(target, props.index + 1);
  void focusList(props.index + 1, target.properties.uuid);
}

/**
 * Focuses a column's list and scrolls it to an item. Only vertically: `scrollIntoView` would interrupt the view's
 * horizontal scrolling.
 *
 * @param {number} levelIndex - The column.
 * @param {string} uuid - The item to scroll to.
 * @returns {Promise<void>} Resolves once the list is focused.
 */
async function focusList(levelIndex: number, uuid: string): Promise<void> {
  await nextTick();

  const pane: HTMLElement | null =
    column.value?.parentElement?.querySelector<HTMLElement>(`[data-level-index="${levelIndex}"] [role="tree"]`) ?? null;
  const item: HTMLElement | null = pane?.querySelector<HTMLElement>(`[data-node-uuid="${uuid}"]`) ?? null;

  if (!pane || !item) {
    return;
  }

  pane.focus({ preventScroll: true });

  const paneRect: DOMRect = pane.getBoundingClientRect();
  const itemRect: DOMRect = item.getBoundingClientRect();

  if (itemRect.top < paneRect.top) {
    pane.scrollTop -= paneRect.top - itemRect.top;
  } else if (itemRect.bottom > paneRect.bottom) {
    pane.scrollTop += itemRect.bottom - paneRect.bottom;
  }
}

/**
 * The DOM id of an item for `aria-activedescendant`, unique across columns.
 *
 * @param {string} uuid - The item's UUID.
 * @returns {string} The id.
 */
function getItemId(uuid: string): string {
  return `hierarchy-item-${props.index}-${uuid}`;
}

/**
 * This column as the target of a move: its items go into the column's parent, at the first column to the top level.
 *
 * @returns {HierarchyMoveTarget} The target.
 */
function getMoveTarget(): HierarchyMoveTarget {
  return { parent: parentCollection.value, columnIndex: props.index };
}

/**
 * Whether the pointer is over a Collection item. Those are drop targets of their own.
 *
 * @param {Input} input - The pointer input of the drag.
 * @returns {boolean} `true` over a Collection item.
 */
function isOverCollection(input: Input): boolean {
  const element: Element | null = getElementFromPointWithoutHoneypot({ x: input.clientX, y: input.clientY });

  return !!element?.closest(".hierarchy-item.collection");
}

/**
 * Selects an item, adds it to the selection (Cmd/Ctrl) or selects a range (Shift), and makes it the cursor. A modifier
 * selection in a column other than the one holding the multiselection starts over with a plain selection, so a
 * selection never spans several columns. Ignored while the column reloads (the overlay only blocks the mouse).
 *
 * @param {string} uuid - The clicked item's UUID.
 * @param {SelectionModifiers} modifiers - The modifier keys held during the click.
 * @returns {void} This function does not return a value.
 */
function handleItemSelected(uuid: string, modifiers: SelectionModifiers): void {
  const entry: HierarchyEntry | undefined = entries.value.find((e) => e.node.properties.uuid === uuid);

  if (!entry || isReloading.value) {
    return;
  }

  cursorUuid.value = uuid;
  isNavigating.value = true;

  const isOtherColumn: boolean = !!multiSelection.value && !hasMultiSelection.value;

  if (modifiers.range && !isOtherColumn) {
    selectRange(entry.node, props.index);
  } else if (modifiers.toggle && !isOtherColumn) {
    toggleItem(entry.node, props.index);
  } else if (uuid !== focusedUuid.value) {
    selectItem(entry.node, props.index);
  }
}

/**
 * How an entry is highlighted: `emphasized` for the selection being worked on (the focused item or this column's
 * multiselection), `unemphasized` for the path item of any other column.
 *
 * @param {HierarchyEntry} entry - The entry to check.
 * @returns {"emphasized" | "unemphasized" | null} The highlight, or null if the entry is not selected.
 */
function getEntrySelection(entry: HierarchyEntry): "emphasized" | "unemphasized" | null {
  const uuid: string = entry.node.properties.uuid;

  if (hasMultiSelection.value) {
    return selectedUuids.value.has(uuid) ? "emphasized" : null;
  }

  if (levels.value[props.index]?.activeItem?.properties.uuid !== uuid) {
    return null;
  }

  return holdsFocusedItem.value ? "emphasized" : "unemphasized";
}

/**
 * Places the cursor on the active item, else the previous cursor if still listed, else the first entry. Shows the
 * focus ring unless the focus comes from another list (Left/Right).
 *
 * @param {FocusEvent} event - The focus event.
 * @returns {void} This function does not return a value.
 */
function handleListFocus(event: FocusEvent): void {
  const previous: string | null = cursorUuid.value;
  const isPreviousListed: boolean = entries.value.some((e: HierarchyEntry) => e.node.properties.uuid === previous);

  isNavigating.value = (event.relatedTarget as HTMLElement | null)?.getAttribute("role") === "tree";
  cursorUuid.value =
    levels.value[props.index]?.activeItem?.properties.uuid ??
    (isPreviousListed ? previous : null) ??
    entries.value[0]?.node.properties.uuid ??
    null;
}

/**
 * ArrowUp/ArrowDown: selects the previous/next item (Shift: a range) and moves the cursor there. An unselected cursor
 * (e.g. after tabbing in) is selected first. At the last loaded entry, waits for the next page.
 *
 * @param {1 | -1} step - Down or up.
 * @param {boolean} extend - Whether to select a range (Shift).
 * @returns {Promise<void>} Resolves once the cursor has moved or nothing is left to move to.
 */
async function moveCursor(step: 1 | -1, extend: boolean): Promise<void> {
  isNavigating.value = true;

  const uuid: string | null = cursorUuid.value;
  const cursorEntry: HierarchyEntry | undefined = entries.value.find((e: HierarchyEntry) => e.node.properties.uuid === uuid);

  if (!cursorEntry) {
    return;
  }

  if (getEntrySelection(cursorEntry) === null) {
    selectCursorItem();
    return;
  }

  if (step === 1 && entries.value.at(-1) === cursorEntry) {
    await fetchNextPage();
    await until(isLoading).toBe(false);

    // The user moved on meanwhile (also drops the repeated presses of a held key)
    if (cursorUuid.value !== uuid || document.activeElement !== scrollPane.value) {
      return;
    }
  }

  const cursorIndex: number = entries.value.indexOf(cursorEntry);
  const target: HierarchyEntry | undefined = cursorIndex === -1 ? undefined : entries.value[cursorIndex + step];

  if (!target) {
    return;
  }

  handleItemSelected(target.node.properties.uuid, { toggle: false, range: extend });
  await focusList(props.index, target.node.properties.uuid);
}

/**
 * ArrowLeft: selects the parent item in the previous column, like clicking it.
 *
 * @returns {void} This function does not return a value.
 */
function returnToParentColumn(): void {
  const parent: HierarchyNode | undefined = path.value[props.index - 1];

  if (!parent) {
    return;
  }

  selectItem(parent, props.index - 1);
  void focusList(props.index - 1, parent.properties.uuid);
}

/**
 * Enter/Space: selects the cursor item like a plain click.
 *
 * @returns {void} This function does not return a value.
 */
function selectCursorItem(): void {
  if (cursorUuid.value) {
    handleItemSelected(cursorUuid.value, { toggle: false, range: false });
  }
}

function handleResize(event: MouseEvent): void {
  if (!column.value) {
    return;
  }

  const newWidth: number = event.clientX - column.value.getBoundingClientRect().left;
  column.value.style.width = `${newWidth}px`;
}

function startResize(): void {
  window.addEventListener("mousemove", handleResize);
}

function endResize(): void {
  window.removeEventListener("mousemove", handleResize);
}
</script>

<template>
  <div v-if="levels[props.index]" ref="column" class="column flex flex-col p-1" :data-level-index="props.index">
    <div class="header flex gap-1">
      <InputText
        v-model="searchInput"
        size="small"
        class="w-full"
        spellcheck="false"
        placeholder="Search..."
        title="Filter by name or text"
        @update:model-value="debouncedRefetchAfterQueryChange"
      />
      <Button size="small" severity="secondary" title="Filter the listing" class="shrink-0" @click="toggleFilterPopover">
        <i class="icon-filter" :class="{ 'filter-active': hasActiveFilters }" />
      </Button>
      <SplitButton
        ref="sort-button"
        size="small"
        severity="secondary"
        dropdown-icon="icon-chevron-down"
        :icon="`icon-arrow-${levels[props.index].query.sort.order === 'asc' ? 'down' : 'up'}-narrow-wide`"
        :model="sortMenuItems"
        class="shrink-0"
        :button-props="{ title: 'Change sort direction' }"
        :menu-button-props="{ title: 'Choose what to sort by' }"
        @click="handleChangeSortOrderClick"
      >
        <template #item="{ item, props: itemProps }">
          <a v-bind="itemProps.action" :title="item.title">
            <i v-if="item.leadingIcon" v-bind="itemProps.icon" :class="item.leadingIcon" aria-hidden="true"></i>
            <span v-bind="itemProps.label">{{ item.label }}</span>
            <i v-if="item.selected" v-bind="itemProps.icon" class="icon-check ml-auto" aria-label="Selected"></i>
          </a>
        </template>
      </SplitButton>
    </div>
    <FilterPopover
      ref="filter-popover"
      :filters="filters"
      :part-of-ref="parentClassifierRef"
      @apply="handleApplyFilters"
      @clear="handleClearFilters"
    />
    <div
      ref="content-wrapper"
      class="content-wrapper"
      :class="{
        'is-drop-target': dropMode !== null,
        'is-link-target': dropMode === 'link',
        'is-saving': isSaving,
      }"
    >
      <LoadingSpinner v-if="isReloading" :size="20" color="grey" />
      <div
        ref="scroll-pane"
        class="content scrollbar-on-demand"
        role="tree"
        tabindex="0"
        aria-multiselectable="true"
        :aria-activedescendant="cursorUuid ? getItemId(cursorUuid) : undefined"
        :class="{ 'is-stale': isReloading, 'is-navigating': isNavigating, 'is-scrolling': isScrolling }"
        @focus="handleListFocus"
        @blur="isNavigating = false"
      >
        <template v-for="entry in entries" :key="entry.node.properties.uuid">
          <HierarchyItem
            :id="getItemId(entry.node.properties.uuid)"
            :entry="entry"
            :selection="getEntrySelection(entry)"
            :depth="props.index"
            :can-drag="canMoveItems"
            @item-selected="handleItemSelected"
          ></HierarchyItem>
        </template>
        <div v-if="isLoading && !isReloading" class="text-center" title="More data are loading...">
          <span class="icon-loader-circle animate-spin"></span>
        </div>
      </div>
      <Button
        v-if="canCreateNodes && addMenuItems.length > 0"
        class="add-button"
        severity="secondary"
        icon="icon-plus"
        title="Add new element"
        @click="handleAddClick"
      />
      <FilterableMenu v-if="canCreateNodes" ref="add-menu" :model="addMenuItems as MenuItem[]">
        <template #itemicon="{ item }">
          <i v-if="typeof item.icon === 'string'" :class="item.icon"></i>
          <RAMENNodeIcon v-else :spec="(item as NodeMenuItem).icon" />
        </template>
      </FilterableMenu>
    </div>
    <div class="footer">
      <div class="count text-xs text-right pr-4">{{ entries.length }}/{{ state.pagination?.totalRecords ?? 0 }}</div>
    </div>
  </div>
  <div ref="resizer" class="resizer" title="Hold down mouse and drag to resize column">
    <div class="handle"></div>
  </div>
</template>

<style scoped>
.column {
  display: flex;
  width: 220px;
}

.resizer {
  padding: 10px 0;
  background-color: var(--p-splitter-gutter-background);
  width: 7px;
  cursor: col-resize;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;

  .handle {
    width: 3px;
    border-radius: 5px;
    background-color: rgb(143, 143, 143);
    height: 50px;
  }
}

.header > * {
  min-width: 0;
}

.filter-active {
  color: var(--p-primary-color);
}

.content-wrapper {
  position: relative;
  display: flex;
  flex-grow: 1;
  min-height: 0;
  border-radius: 4px;

  &.is-drop-target,
  &.is-saving {
    outline: 2px solid var(--p-primary-color);
    outline-offset: -2px;
    background-color: color-mix(in srgb, var(--p-primary-color) 8%, transparent);
  }

  &.is-link-target {
    outline-style: dashed;
  }

  &.is-saving {
    cursor: progress;
  }
}

.content {
  overflow-y: auto;
  overflow-x: hidden;
  flex-grow: 1;
}

.content:focus-visible {
  outline: var(--p-focus-ring-width) var(--p-focus-ring-style) var(--p-button-secondary-focus-ring-color);
  outline-offset: calc(-1 * var(--p-focus-ring-width));
  box-shadow: var(--p-focus-ring-shadow);

  &.is-navigating {
    outline: none;
    box-shadow: none;
  }
}

/* Stale listing shown behind the column wide spinner while the column refetches */
.is-stale {
  opacity: 0.4;
  pointer-events: none;
}

.add-button {
  position: absolute;
  right: 0.75rem;
  bottom: 0.75rem;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
  transition: all 0.15s ease;
}
</style>
