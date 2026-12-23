<script setup lang="ts">
import { ComputedRef, computed } from "vue";
import Button from "primevue/button";

const props = defineProps<{
  position: string;
  sidebarIsCollapsed: boolean;
  defaultWidth: number;
  isActive: boolean;
}>();

const emit = defineEmits(["toggleSidebar"]);

const { position, defaultWidth } = props;
// Can not be destructured since reactivity would be lost
const sidebarIsCollapsed: ComputedRef<boolean> = computed(() => props.sidebarIsCollapsed);
const isActive: ComputedRef<boolean> = computed(() => props.isActive);
const width: ComputedRef<number> = computed(() => (sidebarIsCollapsed.value ? 0 : defaultWidth));

const toggleIcon: ComputedRef<string> = computed(() => {
  if (position === "left") {
    return sidebarIsCollapsed.value ? "icon-chevron-right" : "icon-chevron-left";
  } else {
    return sidebarIsCollapsed.value ? "icon-chevron-left" : "icon-chevron-right";
  }
});

const resizerClasses: ComputedRef<string> = computed(() => {
  return ["resizer", `resizer-${position}`, isActive.value ? "active" : "", sidebarIsCollapsed.value ? "collapsed" : ""].join(
    " ",
  );
});

function toggleSidebar() {
  // This sends the OLD value to the parent element where the state is updated and passed into here.
  emit("toggleSidebar", position, sidebarIsCollapsed.value);
}
</script>

<template>
  <div class="shrink-0" :resizer-id="position" :class="resizerClasses" :style="{ minWidth: width + 'px' }">
    <Button
      :class="['handle', `handle-${position}`]"
      :style="{ color: 'black' }"
      :icon="toggleIcon"
      severity="secondary"
      outlined
      :title="sidebarIsCollapsed ? 'Expand sidebar' : 'Collapse sidebar'"
      @click="toggleSidebar"
    ></Button>
  </div>
</template>

<style scoped>
.resizer {
  cursor: col-resize;
  position: relative;
  background-color: var(--p-surface-50);

  --height: 3.5rem;
  --width: 1.5rem;

  &::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 1px;
    background-color: var(--p-content-border-color);
    transition: background-color 150ms;
  }

  &.resizer-left::before {
    left: auto;
    right: 0;
  }

  &:hover:not(:has(.handle:hover))::before,
  &.active::before {
    background-color: var(--p-primary-color);
  }

  &.collapsed::before {
    display: none;
  }

  .handle {
    position: absolute;
    top: 50%;
    height: var(--height);
    width: var(--width);
    transform: translateY(-50%);
    opacity: 0.4;
    transition: opacity 150ms;

    &.handle-left {
      left: 100%;
      border-left: none;
      border-radius: 0 calc(var(--width) / 2) calc(var(--width) / 2) 0;
    }

    &.handle-right {
      right: 100%;
      border-right: none;
      border-radius: calc(var(--width) / 2) 0 0 calc(var(--width) / 2);
    }
  }

  .handle:hover,
  .handle:focus-visible {
    opacity: 1;
  }

  @media (prefers-reduced-motion: reduce) {
    .handle {
      transition: none;
    }
  }
}
</style>
