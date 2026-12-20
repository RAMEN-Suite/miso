<script setup lang="ts">
import { useTemplateRef } from "vue";
import type { IconSpec } from "../models/types";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import { useHierarchyDropTarget } from "../composables/useHierarchyDropTarget";
import type { HierarchyMoveTarget } from "../utils/helper/hierarchyMove";

const props = defineProps<{
  icon?: string | IconSpec;
  label?: string;
  /** The breadcrumb's link attributes: its classes, passthrough and click */
  linkProps: object;
  /** Where hierarchy items dropped onto the crumb go, `null` if it takes none */
  getTarget: () => HierarchyMoveTarget | null;
}>();

const link = useTemplateRef<HTMLAnchorElement>("link");

const { dropMode, isSaving } = useHierarchyDropTarget(link, () => props.getTarget());
</script>

<template>
  <a
    ref="link"
    href="#"
    v-bind="props.linkProps"
    class="crumb"
    :class="{ 'is-drop-target': dropMode !== null, 'is-link-target': dropMode === 'link', 'is-saving': isSaving }"
  >
    <i v-if="typeof props.icon === 'string'" class="p-breadcrumb-item-icon shrink-0" :class="props.icon" />
    <RAMENNodeIcon v-else-if="props.icon" class="p-breadcrumb-item-icon" :spec="props.icon" />
    <span v-if="props.label" class="p-breadcrumb-item-label truncate min-w-0 leading-6">{{ props.label }}</span>
  </a>
</template>

<style scoped>
/* Room for the drop outline, which sits inside the crumb: the list clips anything outside */
.crumb {
  padding: 2px 4px;
  border-radius: 4px;
}
</style>
