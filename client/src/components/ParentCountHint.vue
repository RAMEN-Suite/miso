<script setup lang="ts">
import { computed } from "vue";
import type { HierarchyNode } from "../models/types";

const props = defineProps<{
  /** A Collection or Content, read with its number of parents */
  node: HierarchyNode;
}>();

/** The number of Collections the node is in, if more than one */
const parentCount = computed<number | null>(() => {
  const count: number = props.node.meta?.parentCount ?? 0;

  return count > 1 ? count : null;
});
</script>

<template>
  <span
    v-if="parentCount !== null"
    class="parent-count-hint"
    role="img"
    :title="`In ${parentCount} collections`"
    :aria-label="`In ${parentCount} collections`"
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
