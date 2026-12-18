<script setup lang="ts">
import { computed, ComputedRef } from "vue";
import { camelCaseToTitleCase, formatPropertyValue } from "../utils/helper/helper";
import { useConfigStore } from "../store/config";
import { isList, isSystemAttribute, isVisible, validateValue } from "../utils/helper/modelHelper";
import { getFieldStatusIcon } from "../composables/useInlinePropertySave";
import type { ModelAttribute, ModelContext } from "../models/types";
import DataInputComponent from "../components/DataInputComponent.vue";
import DataInputGroup from "../components/DataInputGroup.vue";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Data can be of very different shape. Maybe fix in the future
const properties = defineModel<any>();

const props = defineProps<{
  /** The model attributes to show, in order */
  fields: ModelAttribute[];
  mode?: "edit" | "view";
  /** Locks all inputs temporarily, e.g. while a request is pending */
  disabled?: boolean;
}>();

const context: ModelContext = useConfigStore().getModelContext();

const isViewMode: ComputedRef<boolean> = computed(() => props.mode === "view");

// System attributes are set by the server, so they are no inputs
const visibleFields: ComputedRef<ModelAttribute[]> = computed(() =>
  props.fields.filter((field) => isVisible(context, field) && (isViewMode.value || !isSystemAttribute(context, field))),
);

/**
 * Formats a property for read-only display in the properties table.
 *
 * @param {ModelAttribute} field - The attribute of the field to display.
 * @returns {string} The formatted, human-readable value.
 */
function displayValue(field: ModelAttribute): string {
  return formatPropertyValue(properties.value?.[field.attribute.name], context, field);
}

/**
 * Why the value of a field doesn't match the model, updated while typing.
 *
 * @param {ModelAttribute} field - The attribute of the field.
 * @returns {string | null} The messages, or `null` if the value is valid.
 */
function invalidMessage(field: ModelAttribute): string | null {
  const problems: string[] = validateValue(context, field, properties.value?.[field.attribute.name]);

  return problems.length > 0 ? problems.join(" ") : null;
}
</script>

<template>
  <form>
    <table v-if="visibleFields.length > 0" class="properties-table">
      <tr
        v-for="field in visibleFields"
        :key="field.attribute.name"
        class="properties-row"
        :class="{ 'is-multiline': !isViewMode && isList(field) }"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- No id as component prop currently -->
        <td class="properties-label">
          <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- No id as component prop currently -->
          <label :for="field.attribute.name">{{ camelCaseToTitleCase(field.attribute.name) }}</label>
        </td>
        <td class="properties-value value-with-status">
          <span
            v-if="!isViewMode && invalidMessage(field)"
            v-tooltip.top="invalidMessage(field)"
            class="field-status input-status is-error"
            :class="getFieldStatusIcon({ state: 'error' })"
          ></span>
          <span v-if="isViewMode" class="properties-text">{{ displayValue(field) }}</span>
          <DataInputGroup
            v-else-if="isList(field)"
            v-model="properties[field.attribute.name]"
            :attribute="field"
            :mode="props.mode"
            :disabled="props.disabled"
          />
          <DataInputComponent
            v-else
            v-model="properties[field.attribute.name]"
            :attribute="field"
            :mode="props.mode"
            :disabled="props.disabled"
          />
        </td>
      </tr>
    </table>
  </form>
</template>

<style scoped></style>
