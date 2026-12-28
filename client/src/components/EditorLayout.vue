<script setup lang="ts">
import { computed, ref } from "vue";
import { useEventListener } from "@vueuse/core";
import EditorActionButtonsPane from "./EditorActionButtonsPane.vue";
import EditorMetadata from "./EditorMetadata.vue";
import EditorResizer from "./EditorResizer.vue";
import EditorSidebar from "./EditorSidebar.vue";
import LoadingSpinner from "./LoadingSpinner.vue";
import PageOverlay from "./PageOverlay.vue";
import { injectContentSession } from "../composables/useContentSession";

type SidebarPosition = "left" | "right";

interface SidebarConfig {
  isCollapsed: boolean;
  width: number;
}

defineSlots<{
  /** The editor's parts in the left sidebar, below the metadata, e.g. a table of contents */
  left?: () => unknown;
  /** The editor's toolbars above it */
  toolbar?: () => unknown;
  /** The editor itself, with what is drawn beside it */
  editor?: () => unknown;
  /** Further buttons next to save and cancel */
  actions?: () => unknown;
  /** The editor's parts in the right sidebar, e.g. the annotations */
  right?: () => unknown;
}>();

const RESIZER_WIDTH = 5 as const;

const { content, savedContent, fields, isSaving, saveBlockedReason, cancel, save } = injectContentSession();

const sidebars = ref<Record<SidebarPosition, SidebarConfig>>({
  left: { isCollapsed: false, width: 350 },
  right: { isCollapsed: false, width: 350 },
});

/** The sidebar whose resizer is dragged, `null` while none is */
const activeResizer = ref<SidebarPosition | null>(null);

const mainWidth = computed<number>(() => {
  const leftWidth: number = sidebars.value.left.isCollapsed ? 0 : sidebars.value.left.width;
  const rightWidth: number = sidebars.value.right.isCollapsed ? 0 : sidebars.value.right.width;

  return window.innerWidth - leftWidth - rightWidth - RESIZER_WIDTH * 2;
});

useEventListener("mousedown", handleMouseDown);
useEventListener("mouseup", handleMouseUp);

/**
 * Starts resizing a sidebar when its resizer is pressed.
 *
 * @param {MouseEvent} event - The mousedown event anywhere on the page.
 * @returns {void} This function does not return any value.
 */
function handleMouseDown(event: MouseEvent): void {
  if (!(event.target as Element).classList.contains("resizer")) {
    return;
  }

  const side: string | null = (event.target as Element).getAttribute("resizer-id");

  if (side !== "left" && side !== "right") {
    return;
  }

  event.preventDefault();

  activeResizer.value = side;

  window.addEventListener("mousemove", handleResize);
}

function handleMouseUp(): void {
  activeResizer.value = null;
  window.removeEventListener("mousemove", handleResize);
}

/**
 * Sets the width of the sidebar being resized from the pointer position.
 *
 * @param {MouseEvent} event - The mousemove event.
 * @returns {void} This function does not return any value.
 */
function handleResize(event: MouseEvent): void {
  if (!activeResizer.value) {
    return;
  }

  sidebars.value[activeResizer.value].width = activeResizer.value === "left" ? event.clientX : window.innerWidth - event.clientX;
}

function toggleSidebar(position: SidebarPosition, wasCollapsed: boolean): void {
  sidebars.value[position].isCollapsed = !wasCollapsed;
}
</script>

<template>
  <div class="page-container flex h-full">
    <PageOverlay v-if="isSaving">
      <LoadingSpinner />
    </PageOverlay>
    <EditorSidebar position="left" :is-collapsed="sidebars.left.isCollapsed" :width="sidebars.left.width">
      <EditorMetadata
        v-if="content && savedContent"
        v-model:properties="content.properties"
        :fields="fields"
        :saved-content="savedContent"
      />
      <slot name="left" />
    </EditorSidebar>
    <EditorResizer
      position="left"
      :is-active="activeResizer === 'left'"
      :default-width="RESIZER_WIDTH"
      :sidebar-is-collapsed="sidebars.left.isCollapsed"
      @toggle-sidebar="toggleSidebar"
    />
    <section class="main flex flex-col grow min-w-0 px-4 pb-0 pt-4" :style="{ width: mainWidth + 'px' }">
      <slot name="toolbar" />
      <slot name="editor" />
      <EditorActionButtonsPane :disabled="isSaving" :save-blocked-reason="saveBlockedReason" @save="save" @cancel="cancel">
        <slot name="actions" />
      </EditorActionButtonsPane>
    </section>
    <EditorResizer
      position="right"
      :is-active="activeResizer === 'right'"
      :default-width="RESIZER_WIDTH"
      :sidebar-is-collapsed="sidebars.right.isCollapsed"
      @toggle-sidebar="toggleSidebar"
    />
    <EditorSidebar position="right" :is-collapsed="sidebars.right.isCollapsed" :width="sidebars.right.width">
      <slot name="right" />
    </EditorSidebar>
  </div>
</template>
