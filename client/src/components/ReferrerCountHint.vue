<script setup lang="ts">
import { computed } from "vue";
import type { EntityNode, HierarchyNode } from "../models/types";

const props = defineProps<{
  /** A Collection, Content or Entity, read with its number of referring annotations */
  node: HierarchyNode | EntityNode;
}>();

/** The number of annotations that refer to the node, if any */
const referrerCount = computed<number | null>(() => {
  const count: number = props.node.meta?.referrerCount ?? 0;

  return count > 0 ? count : null;
});

const label = computed<string>(() =>
  referrerCount.value === 1 ? "Referenced once" : `Referenced ${referrerCount.value} times`,
);
</script>

<template>
  <span v-if="referrerCount !== null" class="referrer-count-hint" role="img" :title="label" :aria-label="label">
    <i class="icon-arrow-up-right" aria-hidden="true" />
    <span aria-hidden="true">{{ referrerCount }}</span>
  </span>
</template>

<style scoped>
.referrer-count-hint {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.8rem;
  color: var(--color-text-muted);
}
</style>
