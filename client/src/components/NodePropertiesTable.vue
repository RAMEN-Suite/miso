<script setup lang="ts">
import { computed, ComputedRef } from "vue";
import { camelCaseToTitleCase, formatPropertyValue } from "../utils/helper/helper";
import { useConfigStore } from "../store/config";
import { isVisible } from "../utils/helper/modelHelper";
import type { ModelAttribute } from "../models/types";

const props = defineProps<{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Properties can be of very different shape. Maybe fix in the future
  properties: any;
  /**
   * The model attributes to show; an empty list shows nothing (e.g. an annotation type without properties). Without
   * it, all properties are shown as they are.
   */
  fields?: ModelAttribute[];
}>();

const { getModelContext } = useConfigStore();

interface PropertyRow {
  name: string;
  value: string;
}

const rows: ComputedRef<PropertyRow[]> = computed(() => {
  if (props.fields) {
    return props.fields
      .filter((field: ModelAttribute) => isVisible(getModelContext(), field))
      .map((field: ModelAttribute) => ({
        name: camelCaseToTitleCase(field.attribute.name),
        value: formatPropertyValue(props.properties?.[field.attribute.name], getModelContext(), field),
      }));
  }

  return Object.entries(props.properties ?? {}).map(([name, value]) => ({
    name: camelCaseToTitleCase(name),
    value: formatPropertyValue(value),
  }));
});
</script>

<template>
  <table v-if="rows.length > 0" class="properties-table">
    <tr v-for="row in rows" :key="row.name" class="properties-row">
      <td class="properties-label">{{ row.name }}</td>
      <td class="properties-value">{{ row.value }}</td>
    </tr>
  </table>
</template>

<style scoped></style>
