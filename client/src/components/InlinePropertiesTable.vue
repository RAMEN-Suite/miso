<script setup lang="ts">
import { ModelAttribute } from "../models/types";
import { camelCaseToTitleCase } from "../utils/helper/helper";
import { isList } from "../utils/helper/modelHelper";
import { CommitOptions, FieldSaveState, getFieldStatusIcon } from "../composables/useInlinePropertySave";
import DataInputComponent from "./DataInputComponent.vue";
import DataInputGroup from "./DataInputGroup.vue";

// Union types can't be written inline in the template, since the linter reads `|` as a (deprecated) filter
type ArrayPropertyValue = unknown[] | null;

defineProps<{
  /** The attributes to show, one row each */
  fields: ModelAttribute[];
  /** The property values the inputs show */
  properties: Record<string, unknown>;
  /** Save state per property name */
  fieldStates: Record<string, FieldSaveState>;
}>();

const emit = defineEmits<{
  /** An input changed its value */
  (e: "input", field: ModelAttribute, value: unknown): void;
  /** The property changed and should be saved; `row` holds its inputs for the native constraints, if known */
  (e: "commit", field: ModelAttribute, row: HTMLElement | null, options: CommitOptions): void;
  /** The saved value of the property should be restored */
  (e: "revert", field: ModelAttribute): void;
}>();

/**
 * Leaves a text or number input on Enter, which saves it.
 *
 * @param {KeyboardEvent} event - The keydown event of the row.
 * @returns {void} This function does not return any value.
 */
function handleFieldEnter(event: KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement && event.target.type !== "checkbox") {
    event.target.blur();
  }
}

/**
 * Restores the saved value on Escape and leaves the field.
 *
 * @param {ModelAttribute} field - The attribute.
 * @param {KeyboardEvent} event - The keydown event of the row.
 * @returns {void} This function does not return any value.
 */
function handleFieldEscape(field: ModelAttribute, event: KeyboardEvent): void {
  emit("revert", field);
  (event.target as HTMLElement).blur();
}

/**
 * Saves the property when the focus leaves one of its inputs. Within the row (e.g. Tab to the next list item) only a
 * valid value is saved: an incomplete list is marked once the row is left.
 *
 * @param {ModelAttribute} field - The attribute.
 * @param {FocusEvent} event - The focusout event of the row.
 * @returns {void} This function does not return any value.
 */
function handleFieldFocusOut(field: ModelAttribute, event: FocusEvent): void {
  const row: HTMLElement = event.currentTarget as HTMLElement;
  const staysInRow: boolean = event.relatedTarget instanceof Node && row.contains(event.relatedTarget);

  emit("commit", field, row, { quiet: staysInRow });
}
</script>

<template>
  <table v-if="fields.length > 0" class="properties-table">
    <tr
      v-for="field in fields"
      :key="field.attribute.name"
      class="properties-row"
      :class="{ 'is-multiline': isList(field) }"
      @focusout="handleFieldFocusOut(field, $event)"
      @keydown.enter="handleFieldEnter"
      @keydown.escape="handleFieldEscape(field, $event)"
    >
      <td class="properties-label">
        <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- No id as component prop currently -->
        <label :for="field.attribute.name">{{ camelCaseToTitleCase(field.attribute.name) }}</label>
      </td>
      <td class="properties-value value-with-status">
        <span
          v-if="fieldStates[field.attribute.name]"
          v-tooltip.top="fieldStates[field.attribute.name].message"
          class="field-status input-status"
          :class="[`is-${fieldStates[field.attribute.name].state}`, getFieldStatusIcon(fieldStates[field.attribute.name])]"
        ></span>
        <DataInputGroup
          v-if="isList(field)"
          :model-value="properties[field.attribute.name] as ArrayPropertyValue"
          :attribute="field"
          mode="edit"
          @update:model-value="(value) => emit('input', field, value)"
          @item-deleted="emit('commit', field, null, { quiet: true })"
        />
        <DataInputComponent
          v-else
          :model-value="properties[field.attribute.name]"
          :attribute="field"
          mode="edit"
          @update:model-value="(value) => emit('input', field, value)"
        />
      </td>
    </tr>
  </table>
</template>

<style scoped>
.properties-table :deep(.p-inputtext),
.properties-table :deep(.p-select) {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}

.properties-table :deep(.p-inputtext:enabled:hover),
.properties-table :deep(.p-select:not(.p-disabled):hover) {
  background: var(--p-content-hover-background);
}

.properties-table :deep(.p-inputtext:enabled:focus),
.properties-table :deep(.p-select.p-focus) {
  border-color: var(--p-inputtext-focus-border-color);
  background: var(--p-inputtext-background);
}

.properties-table :deep(.p-inputnumber-button-group),
.properties-table :deep(.p-select-dropdown) {
  opacity: 0;
  transition: opacity 0.15s;
}

.properties-row:hover :deep(.p-inputnumber-button-group),
.properties-row:focus-within :deep(.p-inputnumber-button-group),
.properties-row:hover :deep(.p-select-dropdown),
.properties-row:focus-within :deep(.p-select-dropdown) {
  opacity: 1;
}

.properties-table :deep(.p-invalid) {
  border-color: var(--p-inputtext-invalid-border-color);
}
</style>
