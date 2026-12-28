<script setup lang="ts">
import { computed, ref } from "vue";
import { useEventListener } from "@vueuse/core";
import EditorActionButtonsPane from "./EditorActionButtonsPane.vue";
import EditorMetadata from "./EditorMetadata.vue";
import EditorResizer from "./EditorResizer.vue";
import EditorSidebar from "./EditorSidebar.vue";
import { ContentNode, ModelAttribute } from "../models/types.ts";

type SidebarPosition = "left" | "right";

interface SidebarConfig {
  isCollapsed: boolean;
  width: number;
}

/** The properties of the Content, edited in the metadata section and saved with the editor's save */
const properties = defineModel<Record<string, unknown>>("properties", { required: true });

defineProps<{
  /** The Content's visible properties without its body */
  fields: ModelAttribute[];
  /** The Content as last saved */
  savedContent: ContentNode;
  /** Disables save and cancel, e.g. while a save is running */
  disabled: boolean;
  /** Why the Content can't be saved, `undefined` if it can */
  saveBlockedReason?: string;
}>();

const emit = defineEmits<{ save: []; cancel: [] }>();

defineSlots<{
  /** The editor's parts in the left sidebar, below the metadata, e.g. a table of contents */
  left?: () => unknown;
  /** The editor's toolbars above it */
  toolbar?: () => unknown;
  /** The editor itself */
  default?: () => unknown;
  /** Further buttons next to save and cancel */
  actions?: () => unknown;
  /** The editor's parts in the right sidebar, e.g. the annotations */
  right?: () => unknown;
}>();

const RESIZER_WIDTH = 5 as const;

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
    <EditorSidebar position="left" :is-collapsed="sidebars.left.isCollapsed" :width="sidebars.left.width">
      <EditorMetadata v-model:properties="properties" :fields="fields" :saved-content="savedContent" />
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
      <slot />
      <EditorActionButtonsPane
        :disabled="disabled"
        :save-blocked-reason="saveBlockedReason"
        @save="emit('save')"
        @cancel="emit('cancel')"
      >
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
