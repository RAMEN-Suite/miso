<script setup lang="ts">
import { DeepReadonly, useTemplateRef } from "vue";
import Button from "primevue/button";
import Menu from "primevue/menu";
import { MenuItem } from "primevue/menuitem";
import { SmartView } from "../models/types";

const SMART_VIEW_ICON: string = "icon-folder-cog";
const SMART_VIEW_ICON_ACTIVE: string = "icon-folder-cog";

const props = defineProps<{
  view: DeepReadonly<SmartView>;
  isActive: boolean;
  /** Icon only, for the collapsed sidebar */
  compact?: boolean;
}>();

const emit = defineEmits<(e: "select" | "edit" | "delete") => void>();

const menu = useTemplateRef<InstanceType<typeof Menu>>("menu");

const menuItems: MenuItem[] = [
  { label: "Edit", icon: "icon-pencil", command: () => emit("edit") },
  { label: "Delete", icon: "icon-trash-2", command: () => emit("delete") },
];

function handleOpenMenu(event: Event): void {
  menu.value?.toggle(event);
}
</script>

<template>
  <li>
    <div
      class="nav-item flex items-center gap-2 p-1"
      :class="{ active: props.isActive, compact: props.compact }"
      role="link"
      tabindex="0"
      :aria-current="props.isActive ? 'true' : undefined"
      :title="`Show everything matching ${props.view.label}`"
      @click="emit('select')"
      @keydown.enter.self="emit('select')"
      @keydown.space.self="emit('select')"
    >
      <i :class="[props.isActive ? SMART_VIEW_ICON_ACTIVE : SMART_VIEW_ICON, 'shrink-0']" />

      <span
        v-if="!props.compact"
        role="button"
        tabindex="0"
        class="text-sm grow min-w-0 text-ellipsis overflow-hidden whitespace-nowrap select-none"
        :title="`Show everything matching ${props.view.label}. Double-click to edit`"
        @dblclick="emit('edit')"
        @keydown.enter="emit('edit')"
        @keydown.space="emit('edit')"
      >
        {{ props.view.label }}
      </span>

      <Button
        v-if="!props.compact"
        class="row-action"
        icon="icon-ellipsis-vertical"
        severity="secondary"
        text
        rounded
        size="small"
        :title="`More options for ${props.view.label}`"
        :aria-label="`More options for ${props.view.label}`"
        @click.stop="handleOpenMenu"
      />
    </div>

    <Menu ref="menu" :model="menuItems" popup dismissable close-on-escape />
  </li>
</template>

<style scoped>
/* Like the sidebar's other rows (see HierarchySidebar) */
.nav-item {
  height: 2rem;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.1s;

  &:hover {
    background-color: color-mix(in srgb, var(--p-text-color) 6%, transparent);
  }

  &.active {
    background-color: color-mix(in srgb, var(--p-primary-color) 15%, transparent);
  }

  /* Square in the rail, with the icon where it sits expanded */
  &.compact {
    padding-inline: 0.5rem;
  }

  /* The menu button stays out of the way until the row is hovered or keyboard-focused */
  .row-action {
    opacity: 0;
    transition: opacity 0.1s;
  }

  &:hover .row-action,
  &:focus-within .row-action {
    opacity: 1;
  }

  /* Square and small enough for the row; `.p-button` outweighs PrimeVue's size rules for small rounded icon buttons */
  .row-action.p-button {
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
  }
}
</style>
