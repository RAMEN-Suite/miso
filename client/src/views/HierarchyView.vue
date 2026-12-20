<script setup lang="ts">
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";
import { useHierarchyStore } from "../store/hierarchy.ts";
import HierarchyBreadcrumbs from "../components/HierarchyBreadcrumbs.vue";
import HierarchyColumn from "../components/HierarchyColumn.vue";
import HierarchySidebar from "../components/HierarchySidebar.vue";
import FocusPane from "../components/FocusPane.vue";
import { useAppStore } from "../store/app.ts";
import { MenuItem } from "primevue/menuitem";
import { computed, DeepReadonly, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { useSmartViewsStore } from "../store/smartViews.ts";
import { SmartView, Tag } from "../models/types.ts";
import { useTagsStore } from "../store/tags.ts";
import { normalizeTagColor } from "../config/tags.ts";
import { useEventListener, useResizeObserver, useScroll } from "@vueuse/core";
import { useHotkey } from "@tanstack/vue-hotkeys";
import { useDeleteHierarchySelection } from "../composables/useDeleteHierarchySelection.ts";
import { isHierarchyDrag, useHierarchyDragDrop } from "../composables/useHierarchyDragDrop.ts";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";

const { openModals } = useAppStore();
const {
  hasPendingUpdates,
  levels,
  multiSelection,
  path,
  root,
  clearMultiSelection,
  clearSelection,
  initialize,
  selectAll,
  setRoot,
  updatePath,
} = useHierarchyStore();
const { deleteSelection } = useDeleteHierarchySelection();
const { cutData, draggedData, canStartDrag, cutSelection, forgetCut, pasteCut, registerDragMonitor } = useHierarchyDragDrop();
const { getSmartView } = useSmartViewsStore();
const { getTag } = useTagsStore();

const breadcrumbHome = computed<MenuItem>(() => {
  if (root.value.kind === "database") {
    return { icon: "icon-home" };
  } else if (root.value.kind === "smartView") {
    const view: SmartView | null = getSmartView(root.value.uuid);

    return { icon: "icon-folder-cog", label: view?.label ?? "" };
  } else {
    const tag: DeepReadonly<Tag> | null = getTag(root.value.uuid);

    return { icon: "icon-tag", label: tag?.label ?? "", color: normalizeTagColor(tag?.appearance?.color) };
  }
});

/** Whether the sidebar is collapsed to its icon rail */
const isSidebarCollapsed = ref<boolean>(false);

const columnsContainer = useTemplateRef<HTMLDivElement>("columns-container");
const columnsTrack = useTemplateRef<HTMLDivElement>("columns-track");

initialize();

onUnmounted(() => setRoot({ kind: "database" }));

useEventListener(window, "beforeunload", (event: BeforeUnloadEvent) => {
  if (hasPendingUpdates.value || openModals.value.length > 0) {
    event.preventDefault();
  }
});

// Hotkeys only fire while the focus is inside the columns (not in their search inputs) and no modal is open
const canUseHotkeys = (): boolean => openModals.value.length === 0;
const canUseEscapeHotkey = (): boolean => canUseHotkeys() && (!!multiSelection.value || !!cutData.value);
// Cut and paste: the keyboard way to move
const canUseCutHotkeys = (): boolean => canUseHotkeys() && !draggedData.value && canStartDrag();
const canUseDeleteHotkeys = (): boolean => canUseCutHotkeys() && (!!multiSelection.value || path.value.length > 0);

const hotkeyOptions = { target: columnsContainer, ignoreInputs: true };

useHotkey("Escape", () => handleEscape(), { ...hotkeyOptions, enabled: canUseEscapeHotkey });
useHotkey("Delete", () => deleteSelection(), { ...hotkeyOptions, enabled: canUseDeleteHotkeys });
useHotkey("Mod+A", () => handleSelectAll(), { ...hotkeyOptions, enabled: canUseHotkeys });
useHotkey("Mod+X", () => cutSelection(), { ...hotkeyOptions, enabled: canUseCutHotkeys });
useHotkey("Mod+V", () => void pasteCut(), { ...hotkeyOptions, enabled: () => canUseCutHotkeys() && !!cutData.value });

useScroll(columnsContainer, { onStop: releaseTrackWidth });

watch(path, applyScrollingBehaviour);

// Like Finder: the last column stays in view while the columns area changes its width (focus pane, sidebar, window)
useResizeObserver(columnsContainer, () => scrollToLastColumn("instant"));

onMounted(() => scrollToLastColumn("instant"));

// One monitor for the drags of hierarchy items; the container scrolls sideways to reach columns off screen
watch(columnsContainer, (element, _, onCleanup) => {
  if (!element) {
    return;
  }

  onCleanup(
    combine(registerDragMonitor(), autoScrollForElements({ element, canScroll: ({ source }) => isHierarchyDrag(source.data) })),
  );
});

/**
 * Scrolls the last column into view after the path changed.
 *
 * Locks the track width while the old columns are still rendered,
 * then waits for the new columns to render before scrolling.
 * This guarantees smooth scrolling even on backwards navigation.
 *
 * @returns {Promise<void>} Resolves once the scroll has been started.
 */
async function applyScrollingBehaviour(): Promise<void> {
  lockTrackWidth();

  await nextTick();

  scrollToLastColumn("smooth");
}

function handleBreadcrumbItemClick(data: { index: number; uuid: string }): void {
  updatePath(path.value.slice(0, data.index + 1));
}

/**
 * Ends the multiselection and the cut.
 *
 * @returns {void} This function does not return any value.
 */
function handleEscape(): void {
  clearMultiSelection();
  forgetCut();
}

/**
 * Selects all loaded entries of the column holding the multiselection, or else of the column the
 * keyboard focus is in.
 *
 * @returns {void} This function does not return any value.
 */
function handleSelectAll(): void {
  if (multiSelection.value) {
    selectAll(multiSelection.value.depth);
    return;
  }

  const column: HTMLElement | null = (document.activeElement as HTMLElement | null)?.closest("[data-level-index]") ?? null;
  const depth: number = Number(column?.dataset.levelIndex);

  if (column && !Number.isNaN(depth)) {
    selectAll(depth);
  }
}

/**
 * Keeps the columns track at its current width, so removed columns do not shrink the scroll pane
 * while the smooth scroll is still running.
 *
 * @returns {void} This function does not return any value.
 */
function lockTrackWidth(): void {
  if (columnsTrack.value) {
    columnsTrack.value.style.minWidth = `${columnsTrack.value.offsetWidth}px`;
  }
}

/**
 * Removes the width lock set by {@linkcode lockTrackWidth}, letting the track shrink to its columns again.
 *
 * @returns {void} This function does not return any value.
 */
function releaseTrackWidth(): void {
  if (columnsTrack.value) {
    columnsTrack.value.style.minWidth = "";
  }
}

/**
 * Scrolls the columns container so the last column ends at its right edge.
 *
 * @param {ScrollBehavior} behavior - How to scroll: `"smooth"` animates, `"instant"` jumps.
 * @returns {void} This function does not return any value.
 */
function scrollToLastColumn(behavior: ScrollBehavior): void {
  const container: HTMLDivElement | null = columnsContainer.value;
  const lastElement: HTMLElement | null = (columnsTrack.value?.lastElementChild as HTMLElement | null) ?? null;

  if (!container || !lastElement) {
    return;
  }

  const target: number = Math.max(0, lastElement.offsetLeft + lastElement.offsetWidth - container.clientWidth);

  if (Math.abs(container.scrollLeft - target) < 1) {
    // Nothing to scroll, so `onStop` would never fire and release the lock
    releaseTrackWidth();

    return;
  }

  container.scrollTo({ left: target, behavior });
}
</script>

<template>
  <div class="page flex h-full">
    <HierarchySidebar v-model:collapsed="isSidebarCollapsed" />
    <div class="page-container flex flex-col grow min-w-0 h-full">
      <div class="main grow flex flex-col">
        <div class="breadcrumb-bar flex items-center gap-1 pl-1">
          <HierarchyBreadcrumbs
            :home="breadcrumbHome"
            :path="path"
            accepts-drops
            class="grow min-w-0"
            @item-clicked="handleBreadcrumbItemClick"
            @home-clicked="clearSelection"
          />
        </div>

        <div class="edit-area grow">
          <Splitter
            class="h-full"
            :gutter-size="1"
            :pt="{
              gutter: {
                class: 'hairline-gutter',
                // Replaces the style PrimeVue derives from `gutter-size`, so the width has to be repeated here
                style: {
                  width: '1px',
                  zIndex: 'var(--z-index-gutter)',
                },
              },
            }"
          >
            <SplitterPanel class="overflow-y-auto">
              <div ref="columns-container" class="columns-container h-full overflow-x-scroll">
                <!-- The "relative" class is important for measuring the track width -->
                <div ref="columns-track" class="relative h-full flex w-max">
                  <!-- eslint-disable-next-line vue/valid-v-for -- No key needed currently, column fetches it's new state all the time. TODO: This will likely be refactored in the near future though -->
                  <HierarchyColumn v-for="(_, index) in levels" :index="index" :parent-uuid="levels[index].parentUuid" />
                </div>
              </div>
            </SplitterPanel>
            <SplitterPanel :size="20" class="overflow-y-auto">
              <FocusPane />
            </SplitterPanel>
          </Splitter>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page-container {
  .main,
  .edit-area {
    overflow-y: hidden;
  }
}

/* The panes are separated by hairlines, the splitter needs no frame of its own */
.edit-area :deep(.p-splitter) {
  border: none;
  border-radius: 0;
}

/* Finder-like path bar: separated from the columns by a hairline only */
.breadcrumb-bar {
  border-bottom: 1px solid var(--p-content-border-color);
}

/* A 1px line with a wider invisible grab area, like the column dividers */
.edit-area :deep(.hairline-gutter) {
  position: relative;
  background-color: var(--p-content-border-color);
  transition: background-color 150ms;

  &::after {
    content: "";
    position: absolute;
    inset: 0 -3px;
  }

  &:hover {
    background-color: var(--p-primary-color);
  }

  .p-splitter-gutter-handle {
    display: none;
  }
}
</style>
