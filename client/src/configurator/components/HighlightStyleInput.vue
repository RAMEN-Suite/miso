<script setup lang="ts">
import { ref } from "vue";
import Button from "primevue/button";
import type { HighlightTextStyle } from "../external";
import HighlightCssInput from "./HighlightCssInput.vue";
import HighlightSimpleInput from "./HighlightSimpleInput.vue";

/** How a highlight is edited: with plain-word controls, or as CSS properties for exact values */
type View = "simple" | "css";

defineProps<{ modelValue: HighlightTextStyle | undefined }>();

const emit = defineEmits<{ "update:modelValue": [value: HighlightTextStyle | undefined] }>();

/** Per highlight, so each variant value can be edited in its own view; not persisted */
const view = ref<View>("simple");
</script>

<template>
  <div class="flex flex-col gap-2">
    <HighlightSimpleInput
      v-if="view === 'simple'"
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <HighlightCssInput v-else :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)" />
    <!-- A quiet link at the end: the CSS view is for exact values, most styling needs only the simple one -->
    <Button
      :label="view === 'simple' ? 'Edit as CSS' : 'Back to the simple view'"
      :icon="view === 'simple' ? 'icon-code' : 'icon-sliders-horizontal'"
      link
      size="small"
      class="self-start px-0! text-xs!"
      @click="view = view === 'simple' ? 'css' : 'simple'"
    />
  </div>
</template>
