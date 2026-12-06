<script setup lang="ts">
import { computed, ComputedRef, useTemplateRef } from "vue";
import Button from "primevue/button";
import { AnnotationNode, EditGraph, ModelAnnotationShape, ModelAttribute } from "../models/types";
import { useConfigStore } from "../store/config";
import { findNode } from "../utils/helper/editGraph";
import AnnotationTypeIcon from "./AnnotationTypeIcon.vue";
import NodePropertiesTable from "./NodePropertiesTable.vue";
import AnnotationReferencesSection from "./AnnotationReferencesSection.vue";
import NodePreviewPopover from "./NodePreviewPopover.vue";

const props = defineProps<{
  /** The graph that contains the annotation and its references */
  graph: EditGraph;
  annotationUuid: string;
  /** Blocks all interaction with the note, e.g. while it is being deleted. */
  disabled?: boolean;
  /** The model requires the annotation on its carrier, so it can't be deleted. */
  required?: boolean;
}>();

const annotation = computed<AnnotationNode>(() => findNode(props.graph, props.annotationUuid) as unknown as AnnotationNode);

const emit = defineEmits<{
  edit: [];
  /** Deletion requested, the parent asks for confirmation. */
  delete: [event: Event];
}>();

const { getAnnotationShape, getAnnotationProperties } = useConfigStore();

const popover = useTemplateRef<InstanceType<typeof NodePreviewPopover>>("popover");

const propertyFields: ComputedRef<ModelAttribute[]> = computed(() => getAnnotationProperties(annotation.value));

const shape: ComputedRef<ModelAnnotationShape | undefined> = computed(() => getAnnotationShape(annotation.value));

const label: ComputedRef<string> = computed(() => annotation.value.properties.type);

/**
 * Shows or hides the details popover. Ignores delete clicks (not stopped, the confirmation needs them to position).
 *
 * @param {Event} event - The click or key event, used to anchor the popover.
 * @returns {void} This function does not return any value.
 */
function handleTogglePopover(event: Event): void {
  if (props.disabled || (event.target as HTMLElement).closest(".note-delete")) {
    return;
  }

  popover.value?.toggle(event);
}

/**
 * Closes the details popover and requests editing.
 *
 * @param {MouseEvent} event - The click event.
 * @returns {void} This function does not return any value.
 */
function handleEditFromPopover(event: MouseEvent): void {
  popover.value?.toggle(event);
  emit("edit");
}
</script>

<template>
  <div
    class="note"
    :class="{ 'is-disabled': props.disabled }"
    role="button"
    tabindex="0"
    :aria-disabled="props.disabled"
    :title="`Show ${label} details`"
    :data-annotation-uuid="props.annotationUuid"
    @click="handleTogglePopover"
    @keydown.enter.self.prevent="handleTogglePopover"
    @keydown.space.self.prevent="handleTogglePopover"
  >
    <div class="note-info">
      <span class="note-icon"><AnnotationTypeIcon :shape="shape" /></span>
      <span class="note-label">{{ label }}</span>
    </div>
    <Button
      class="note-delete"
      icon="icon-x"
      severity="secondary"
      variant="text"
      size="small"
      :aria-label="`Delete ${label}`"
      :title="props.required ? `The model requires at least this ${label}` : `Delete ${label}`"
      :disabled="props.disabled || props.required"
      @click="emit('delete', $event)"
    />

    <NodePreviewPopover ref="popover">
      <NodePropertiesTable :properties="annotation.properties" :fields="propertyFields" />
      <AnnotationReferencesSection :model-value="props.graph" :annotation-uuid="props.annotationUuid" mode="view" />
      <div class="flex justify-center">
        <Button
          icon="icon-pencil"
          severity="secondary"
          variant="text"
          size="small"
          :aria-label="`Edit ${label}`"
          :title="`Edit ${label}`"
          :disabled="props.disabled"
          @click="handleEditFromPopover"
        />
      </div>
    </NodePreviewPopover>
  </div>
</template>

<style scoped>
.note {
  display: flex;
  align-items: center;
  padding: 0.25rem 0 0.25rem 0.5rem;
  border: 1px solid var(--p-form-field-border-color);
  border-radius: var(--p-border-radius-md, 5px);
  overflow: hidden;
  background: var(--p-panel-background);
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s;
}

.note:hover,
.note:focus-within {
  border-color: var(--p-primary-color);
}

.note:focus-visible {
  outline: none;
}

.note-info {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  min-width: 0;
}

.note-icon {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
}

.note-label {
  font-weight: bold;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.note-delete {
  flex-shrink: 0;
  width: 1.75rem !important;
  height: 1.75rem !important;
  margin-right: 0.25rem;
  opacity: 0;
  transition: opacity 0.15s;
}

.note:hover .note-delete,
.note:focus-within .note-delete {
  opacity: 1;
}

.note.is-disabled {
  opacity: 0.6;
  border-color: var(--p-form-field-border-color);
  cursor: not-allowed;
}
</style>
