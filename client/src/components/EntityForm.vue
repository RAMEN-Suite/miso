<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef } from "vue";
import Button from "primevue/button";
import ConfirmPopup from "primevue/confirmpopup";
import { useConfirm } from "primevue/useconfirm";
import { EntityNode, ModelAttribute } from "../models/types";
import { useConfigStore } from "../store/config";
import { cloneDeep } from "../utils/helper/helper";
import { isSystemAttribute, isVisible } from "../utils/helper/modelHelper";
import { filterBaseNodeLabels } from "../config/ramen";
import { resolveNodeIcon } from "../config/icons";
import { fillMissingProperties, getFieldStatusIcon, useInlinePropertySave } from "../composables/useInlinePropertySave";
import { useDeleteEntity } from "../composables/useDeleteEntity";
import CollectionLabelInput from "./CollectionLabelInput.vue";
import InlinePropertiesTable from "./InlinePropertiesTable.vue";
import NodeHistoryLine from "./NodeHistoryLine.vue";
import RAMENNodeIcon from "./RAMENNodeIcon.vue";
import ReferrerCountHint from "./ReferrerCountHint.vue";

const props = defineProps<{
  /** The Entity, read with its fingerprint and referrer count */
  entity: EntityNode;
}>();

const emit = defineEmits<{
  /** A property was saved; carries the Entity as the server returned it */
  saved: [entity: EntityNode];
  deleted: [];
}>();

const { getEntityAttributes, getModelContext } = useConfigStore();
const confirm: ReturnType<typeof useConfirm> = useConfirm();
const { isDeleting, deleteEntity } = useDeleteEntity();

const form = useTemplateRef<HTMLDivElement>("form");

// `draft` holds what the inputs show, `saved` what is saved
const draft = ref<EntityNode>(cloneDeep(props.entity));
const saved = ref<EntityNode>(cloneDeep(props.entity));

const { fieldStates, commitField, commitProperty, handleFieldInput, revertProperty } = useInlinePropertySave(
  () => draft.value,
  () => saved.value,
  (updated: EntityNode) => emit("saved", updated),
);

/** The attributes shown in the table; the label is edited in the heading */
const fields = computed<ModelAttribute[]>(() =>
  getEntityAttributes(draft.value).filter(
    (field) =>
      field.attribute.name !== "label" && isVisible(getModelContext(), field) && !isSystemAttribute(getModelContext(), field),
  ),
);

/** The Entity's type label shown in UI texts (e.g. "Person"), "entity" if it has none */
const displayLabel = computed<string>(() => filterBaseNodeLabels(draft.value.nodeLabels).join(", ") || "entity");

fillMissingProperties(draft.value, getEntityAttributes(draft.value));

onBeforeUnmount(commitActiveField);

/**
 * Blurs the focused input inside the form, which saves it via its blur handler.
 *
 * @returns {void} This function does not return any value.
 */
function commitActiveField(): void {
  const active: Element | null = document.activeElement;

  if (active instanceof HTMLElement && form.value?.contains(active)) {
    active.blur();
  }
}

/**
 * Deletes the Entity once the confirmation is accepted.
 *
 * @param {() => void} closePopup - Closes the confirmation popup.
 * @returns {Promise<void>} Resolves when the deletion is done.
 */
async function handleConfirmDeletion(closePopup: () => void): Promise<void> {
  if (await deleteEntity(saved.value)) {
    closePopup();
    emit("deleted");
  }
}

/**
 * Opens the deletion confirmation next to the delete button.
 *
 * @param {Event} event - The click, used to anchor the popup.
 * @returns {void} This function does not return any value.
 */
function handleDeleteClick(event: Event): void {
  confirm.require({
    group: "entity-delete",
    target: event.currentTarget as HTMLElement,
    message: `Delete “${saved.value.properties.label}”? This can't be undone.`,
  });
}

/**
 * Validates the label.
 *
 * @param {unknown} value - The label.
 * @returns {string | null} The validation message, or `null` if the label is valid.
 */
function validateLabel(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? null : "The name must not be empty.";
}
</script>

<template>
  <div ref="form" class="entity-form flex flex-col gap-2">
    <h2 class="label-heading">
      <span class="sr-only">{{ draft.properties.label }}</span>
      <RAMENNodeIcon v-tooltip.hover.top="{ value: displayLabel, showDelay: 50 }" :spec="resolveNodeIcon(draft)" :size="30" />
      <span class="label-input-wrapper">
        <CollectionLabelInput
          v-model:label="draft.properties.label"
          subtle
          :disabled="fieldStates.label?.state === 'saving'"
          @commit="commitProperty('label', validateLabel)"
          @revert="revertProperty('label')"
        />
        <span
          v-if="fieldStates.label"
          v-tooltip.bottom="fieldStates.label.message"
          class="field-status label-status"
          :class="[`is-${fieldStates.label.state}`, getFieldStatusIcon(fieldStates.label)]"
        ></span>
      </span>
    </h2>

    <InlinePropertiesTable
      :fields="fields"
      :properties="draft.properties"
      :field-states="fieldStates"
      @input="handleFieldInput"
      @commit="commitField"
      @revert="(field) => revertProperty(field.attribute.name)"
    />

    <div class="form-footer">
      <div class="counts">
        <ReferrerCountHint v-if="(props.entity.meta?.referrerCount ?? 0) > 0" :node="props.entity" />
      </div>
      <NodeHistoryLine :node="saved" class="history" />
      <div class="actions">
        <Button
          icon="icon-trash"
          size="small"
          text
          severity="danger"
          :title="`Delete ${displayLabel}`"
          :disabled="isDeleting"
          @click="handleDeleteClick"
        />
      </div>
    </div>

    <ConfirmPopup group="entity-delete">
      <template #container="{ message, acceptCallback }">
        <div class="delete-confirmation">
          <span>{{ message.message }}</span>
          <Button
            icon="icon-trash-2"
            label="Delete"
            severity="danger"
            size="small"
            :loading="isDeleting"
            :disabled="isDeleting"
            @click="handleConfirmDeletion(acceptCallback)"
          />
        </div>
      </template>
    </ConfirmPopup>
  </div>
</template>

<style scoped>
.label-heading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  margin: 0;
}

.label-input-wrapper {
  position: relative;
  min-width: 0;
}

.field-status {
  font-size: 0.8125rem;
  color: var(--p-text-muted-color);
}

.field-status.is-error {
  color: var(--p-red-600);
  cursor: help;
}

.label-status {
  position: absolute;
  top: 50%;
  left: 100%;
  height: 1em;
  margin-top: -0.5em;
  margin-left: 0.375rem;
  line-height: 1;
}

.form-footer {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  column-gap: 1rem;
  margin-top: 0.5rem;

  .counts {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .history {
    margin: 0;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
  }
}

.delete-confirmation {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem;
}
</style>
