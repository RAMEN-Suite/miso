<script setup lang="ts">
import { ref } from "vue";
import SelectButton from "primevue/selectbutton";
import type { HighlightTextStyle } from "../external";
import HighlightCssInput from "./HighlightCssInput.vue";
import HighlightSimpleInput from "./HighlightSimpleInput.vue";

/** How a highlight is edited: with plain-word controls, or as CSS properties for exact values */
type View = "simple" | "css";

defineProps<{ modelValue: HighlightTextStyle | undefined }>();

const emit = defineEmits<{ "update:modelValue": [value: HighlightTextStyle | undefined] }>();

const VIEW_OPTIONS: { label: string; value: View }[] = [
  { label: "Simple", value: "simple" },
  { label: "CSS", value: "css" },
];

/** Per highlight, so each variant value can be edited in its own view; not persisted */
const view = ref<View>("simple");
</script>

<template>
  <div class="flex flex-col gap-2">
    <SelectButton
      v-model="view"
      aria-label="Editing view"
      :options="VIEW_OPTIONS"
      option-label="label"
      option-value="value"
      :allow-empty="false"
      size="small"
      class="self-end"
    />
    <HighlightSimpleInput
      v-if="view === 'simple'"
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <HighlightCssInput v-else :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)" />
  </div>
</template>
