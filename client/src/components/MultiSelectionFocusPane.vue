<script setup lang="ts">
import Button from "primevue/button";
import { MultiSelection } from "../models/types";
import { useHierarchyStore } from "../store/hierarchy";
import { useDeleteHierarchySelection } from "../composables/useDeleteHierarchySelection";

const props = defineProps<{
  selection: MultiSelection;
}>();

const { hasPendingUpdates } = useHierarchyStore();
const { deleteSelection } = useDeleteHierarchySelection();
</script>

<template>
  <div class="multi-selection-focus-pane h-full flex flex-col p-2">
    <div class="grow flex flex-col items-center justify-center gap-2 text-center">
      <i class="icon-layers text-3xl" />
      <h3 class="m-0">{{ props.selection.items.length }} elements selected</h3>
    </div>

    <div class="buttons flex justify-center gap-2 pt-2">
      <Button
        :disabled="hasPendingUpdates"
        icon="icon-trash"
        size="small"
        :label="`Delete ${props.selection.items.length} elements`"
        :title="`Delete ${props.selection.items.length} elements`"
        severity="danger"
        text
        @click="deleteSelection"
      ></Button>
    </div>
  </div>
</template>

<style scoped>
.multi-selection-focus-pane {
  outline: 1px solid grey;
}
</style>
