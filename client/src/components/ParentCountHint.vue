<script setup lang="ts">
import { computed } from "vue";
import type { HierarchyNode } from "../models/types";

const props = defineProps<{
  /** A Collection or Content, read with its number of parents */
  node: HierarchyNode;
}>();

/** The number of Collections the node is in */
const parentCount = computed<number>(() => props.node.meta?.parentCount ?? 0);
</script>

<template>
  <span
    class="parent-count-hint"
    role="img"
    :title="`In ${parentCount} collection${parentCount === 1 ? '' : 's'}`"
    :aria-label="`In ${parentCount} collection${parentCount === 1 ? '' : 's'}`"
  >
    <i class="icon-folders" aria-hidden="true" />
    <span aria-hidden="true">{{ parentCount }}</span>
  </span>
</template>

<style scoped>
.parent-count-hint {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}
</style>
