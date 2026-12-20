<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from "vue";
import { detectPlatform } from "@tanstack/vue-hotkeys";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import type { CleanupFn } from "@atlaskit/pragmatic-drag-and-drop/types";
import { CollectionNode, HierarchyEntry, IconSpec, SelectionModifiers } from "../models/types";
import { resolveNodeIcon } from "../config/icons";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import ParentCountHint from "./ParentCountHint.vue";
import { useTagsStore } from "../store/tags";
import { normalizeTagColor } from "../config/tags";
import { getTypeLabelText } from "../utils/helper/modelHelper";
import { useConfigStore } from "../store/config";
import { HierarchyDropMode, HierarchyRowAnimation, useHierarchyDragDrop } from "../composables/useHierarchyDragDrop";
import { HierarchyMoveTarget } from "../utils/helper/hierarchyMove";

const emit = defineEmits<{
  itemSelected: [uuid: string, modifiers: SelectionModifiers];
}>();

const props = defineProps<{
  entry: HierarchyEntry;
  /**
   * How the item is highlighted, like in macOS Finder: `emphasized` for the selection being worked on (the focused
   * item or a multiselection), `unemphasized` for the selected items along the path in the other columns.
   */
  selection: "emphasized" | "unemphasized" | null;
  /** The column the item is listed in */
  depth: number;
  /** Whether the column allows dragging its items (see `canStartDrag` for the conditions that apply everywhere) */
  canDrag: boolean;
}>();

const isMac: boolean = detectPlatform() === "mac";

const { entryIndex, tags } = useTagsStore();
const { getModelContext } = useConfigStore();
const {
  canStartDrag,
  createDragData,
  getRowAnimation,
  isItemDimmed,
  isSavingInto,
  isSpringLoading,
  registerDropTarget,
  setDragPreview,
} = useHierarchyDragDrop();

const item = useTemplateRef<HTMLDivElement>("item");

/** What a drop on this item would do, `null` if nothing it accepts is dragged over it */
const dropMode = shallowRef<HierarchyDropMode | null>(null);

/** Whether the item is dragged, cut, or moved by the write being saved */
const isDimmed = computed<boolean>(() => isItemDimmed(props.entry.node.properties.uuid));

/** Growing in or shrinking away right after a drop */
const rowAnimation = computed<HierarchyRowAnimation | null>(() => getRowAnimation(props.entry.node.properties.uuid, props.depth));

/** Whether a drag rests on the item, which opens it when it stays */
const isOpening = computed<boolean>(() => isSpringLoading(props.entry.node.properties.uuid, props.depth));

/** Whether a move into this item is being saved */
const isSaving = computed<boolean>(() => isSavingInto(getMoveTarget()));

const isCollection = computed<boolean>(() => props.entry.meta.baseLabel === "Collection");

const icon = computed<IconSpec>(() => resolveNodeIcon(props.entry.node));
const tagColors = computed<string[]>(() => {
  const tagUuids: string[] = entryIndex.value.get(props.entry.node.properties.uuid) ?? [];

  return tagUuids.map((uuid) => normalizeTagColor(tags.value.find((tag) => tag.uuid === uuid)?.appearance?.color));
});

const displayText = computed<string>(() => {
  if (isCollection.value) {
    return (props.entry.node as CollectionNode).properties.label;
  }

  return getTypeLabelText(getModelContext(), props.entry.node);
});

// Collections are drop targets; a refusing one blocks the drop (see HierarchyColumn).
watch(item, (element, _, onCleanup) => {
  if (!element) {
    return;
  }

  const cleanups: CleanupFn[] = [
    draggable({
      element,
      canDrag: () => props.canDrag && canStartDrag(),
      // A copy: the drag data must be a plain record
      getInitialData: () => ({ ...createDragData(props.entry.node, props.depth) }),
      onGenerateDragPreview: setDragPreview,
    }),
  ];

  if (isCollection.value) {
    cleanups.push(
      registerDropTarget({
        element,
        getTarget: getMoveTarget,
        onModeChange: (mode) => {
          dropMode.value = mode;
        },
      }),
    );
  }

  onCleanup(combine(...cleanups));
});

const title = computed<string>(() => (isCollection.value ? `Open “${displayText.value}”` : "Show preview"));

/**
 * This item as the target of a move: its items go inside it.
 *
 * @returns {HierarchyMoveTarget} The target.
 */
function getMoveTarget(): HierarchyMoveTarget {
  return { parent: props.entry.node, columnIndex: props.depth };
}

/**
 * Emits the click together with the held modifier keys. Keys are handled by the column's list.
 *
 * @param {MouseEvent} event - The click.
 * @returns {void} This function does not return a value.
 */
function handleItemSelect(event: MouseEvent): void {
  emit("itemSelected", props.entry.node.properties.uuid, {
    toggle: isMac ? event.metaKey : event.ctrlKey,
    range: event.shiftKey,
  });
}
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus, vuejs-accessibility/click-events-have-key-events -- The column's list holds the focus and handles the keys (aria-activedescendant) -->
  <div
    ref="item"
    class="hierarchy-item p-1 select-none"
    role="treeitem"
    :class="{
      emphasized: props.selection === 'emphasized',
      unemphasized: props.selection === 'unemphasized',
      collection: isCollection,
      content: !isCollection,
      'is-dimmed': isDimmed,
      'is-entering': rowAnimation === 'enter',
      'is-leaving': rowAnimation === 'leave',
      'is-drop-target': dropMode !== null,
      'is-link-target': dropMode === 'link',
      'is-saving': isSaving,
      'is-opening': isOpening,
    }"
    :data-node-uuid="props.entry.node.properties.uuid"
    :data-depth="props.depth"
    :title="title"
    :aria-selected="props.selection !== null"
    @click="handleItemSelect"
  >
    <div class="body flex items-center gap-2">
      <RAMENNodeIcon :spec="icon" class="node-icon shrink-0" />
      <div class="text-and-labels grow min-w-0">
        <div class="label" :class="{ 'font-bold': isCollection }">
          {{ displayText }}
        </div>
      </div>
      <ParentCountHint :node="props.entry.node" class="linked shrink-0" />
      <div class="tags flex">
        <span v-for="color in tagColors" :key="color" class="tag-dot" :style="{ backgroundColor: color }"></span>
      </div>
      <i v-if="dropMode === 'link'" class="icon-link chevron shrink-0" aria-hidden="true" />
      <i v-else-if="isCollection" class="icon-chevron-right chevron shrink-0" />
    </div>
  </div>
</template>

<style scoped>
.hierarchy-item {
  border-bottom: 1px solid var(--p-surface-200);
  cursor: pointer;

  &:hover {
    background-color: var(--p-surface-200);
  }

  &.unemphasized {
    background-color: var(--p-surface-200);
  }

  &.emphasized {
    background-color: var(--p-primary-color);
    color: var(--p-primary-contrast-color);

    .label,
    .chevron,
    .linked {
      color: inherit;
    }

    .tag-dot {
      box-shadow: 0 0 0 1.5px var(--p-primary-contrast-color);
    }
  }

  &.is-dimmed {
    opacity: 0.6;
  }

  &.is-drop-target,
  &.is-saving {
    outline: 2px solid var(--p-primary-color);
    outline-offset: -2px;
    border-radius: 4px;
    background-color: color-mix(in srgb, var(--p-primary-color) 12%, transparent);
  }

  /* Linking adds a parent, moving replaces it */
  &.is-link-target {
    outline-style: dashed;
  }

  /* The selected item is filled with the primary color already */
  &.emphasized.is-drop-target,
  &.emphasized.is-saving {
    outline-color: var(--p-primary-contrast-color);
    background-color: var(--p-primary-color);
  }

  &.is-saving {
    cursor: progress;
    animation: saving-pulse 0.8s ease-in-out infinite alternate;
  }

  &.is-opening:not(.is-drop-target) {
    background-color: var(--p-surface-200);
  }

  &.is-opening .chevron {
    color: var(--p-primary-color);
    transform: translateX(3px);
  }

  &.emphasized.is-opening .chevron {
    color: inherit;
  }
}

.hierarchy-item.is-entering {
  overflow: hidden;
  animation: row-expand 200ms ease;
}

/* Starts from the dimmed look of a moved row; stays collapsed until it is removed */
.hierarchy-item.is-leaving {
  overflow: hidden;
  pointer-events: none;
  animation: row-collapse 200ms ease forwards;
}

@keyframes row-expand {
  from {
    max-height: 0;
    padding-top: 0;
    padding-bottom: 0;
    border-bottom-width: 0;
    opacity: 0;
  }

  to {
    max-height: 2.5rem;
  }
}

@keyframes row-collapse {
  from {
    max-height: 2.5rem;
    opacity: 0.6;
  }

  to {
    max-height: 0;
    padding-top: 0;
    padding-bottom: 0;
    border-bottom-width: 0;
    opacity: 0;
  }
}

@keyframes saving-pulse {
  to {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hierarchy-item.is-saving,
  .hierarchy-item.is-entering,
  .hierarchy-item.is-leaving {
    animation: none;
  }
}

.content .label {
  color: hsl(0, 0%, 40%);
}

.label {
  height: 1.5rem;
  font-size: 0.9rem;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tags {
  gap: 2px;

  .tag-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }
}

.chevron,
.hierarchy-item .linked {
  font-size: 0.75rem;
  color: hsl(0, 0%, 45%);
}

.chevron {
  transition:
    color 150ms ease,
    transform 150ms ease;
}

@media (prefers-reduced-motion: reduce) {
  .chevron {
    transition: none;
  }
}

.hierarchy-item .linked {
  gap: 2px;
}

.hierarchy-item .linked :deep(span) {
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
</style>
