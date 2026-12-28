<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";
import { EntityNode, IconSpec } from "../models/types";
import { resolveNodeIcon } from "../config/icons";
import { filterBaseNodeLabels } from "../config/ramen";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";

const props = defineProps<{
  entity: EntityNode;
  /** Highlighted like the focused item of the hierarchy */
  selected: boolean;
  /** Locks the delete button, e.g. while a deletion is running */
  disabled: boolean;
}>();

const emit = defineEmits<{
  select: [];
  open: [];
  delete: [event: Event];
}>();

const icon = computed<IconSpec>(() => resolveNodeIcon(props.entity));

const typeName = computed<string>(() => filterBaseNodeLabels(props.entity.nodeLabels).join(", "));
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, vuejs-accessibility/no-static-element-interactions -- The selection is a visual aid; edit and delete are buttons -->
  <div
    class="entity-list-item flex items-center gap-2 p-1 select-none"
    :class="{ emphasized: props.selected }"
    :data-node-uuid="props.entity.properties.uuid"
    @click="emit('select')"
    @dblclick="emit('open')"
  >
    <RAMENNodeIcon :spec="icon" class="shrink-0" />
    <span class="label grow min-w-0">{{ props.entity.properties.label }}</span>
    <span class="type shrink-0">{{ typeName }}</span>
    <Button
      icon="icon-pencil"
      size="small"
      text
      severity="secondary"
      class="action shrink-0"
      :title="`Edit “${props.entity.properties.label}”`"
      @click.stop="emit('open')"
    />
    <Button
      icon="icon-trash"
      size="small"
      text
      severity="danger"
      class="action shrink-0"
      :title="`Delete “${props.entity.properties.label}”`"
      :disabled="props.disabled"
      @click.stop="emit('delete', $event)"
    />
  </div>
</template>

<style scoped>
/* The selection pills of HierarchyItem */
.entity-list-item {
  margin: 0 4px 1px;
  border-radius: 6px;
  cursor: pointer;

  &:hover {
    background-color: var(--p-surface-100);
  }

  &.emphasized {
    background-color: var(--p-primary-color);
    color: var(--p-primary-contrast-color);

    &:hover {
      background-color: var(--p-primary-hover-color);
    }

    .type,
    .action {
      color: inherit;
    }
  }
}

.label {
  font-size: 0.9rem;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.type {
  font-size: 0.75rem;
  color: hsl(0, 0%, 45%);
}
</style>
