<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import { useIsScrolling } from "../composables/useIsScrolling";

const props = defineProps<{ position: string; isCollapsed: boolean; width: number }>();

const position: string = props.position;

const isCollapsed = computed(() => props.isCollapsed);
const sidebarWidth = computed(() => props.width);

const sidebar = useTemplateRef<HTMLElement>("sidebar");

const isScrolling = useIsScrolling(sidebar);
</script>

<template>
  <section
    ref="sidebar"
    :sidebar-id="position"
    :class="['sidebar', 'sidebar-' + position, isCollapsed ? 'collapsed' : '', { 'is-scrolling': isScrolling }]"
    class="p-4 flex flex-col shrink-0 overflow-y-auto scrollbar-on-demand"
    :style="{ width: sidebarWidth + 'px', background: 'var(--p-surface-50)' }"
  >
    <slot></slot>
  </section>
</template>

<style scoped>
.collapsed {
  display: none !important;
}
</style>
