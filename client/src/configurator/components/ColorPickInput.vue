<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";

const props = defineProps<{
  modelValue: string | undefined;
  /** What the color is for, e.g. "Line color" */
  label: string;
  /** What applies without a color, e.g. "None" */
  emptyLabel: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string | undefined] }>();

/** The native picker only takes `#rrggbb`; other CSS colors (e.g. typed in the CSS view) are shown as custom */
const isHexColor = computed<boolean>(() => !!props.modelValue && /^#[0-9a-f]{6}$/i.test(props.modelValue));

const text = computed<string>(() => {
  if (!props.modelValue) {
    return props.emptyLabel;
  } else if (isHexColor.value) {
    return props.modelValue;
  } else {
    return `Custom (${props.modelValue})`;
  }
});
</script>

<template>
  <div class="flex items-center gap-2 min-w-0">
    <!-- Without a color the picker is faded: its black or white swatch is no value -->
    <input
      type="color"
      :aria-label="label"
      :title="label"
      class="w-8 h-8 shrink-0 cursor-pointer disabled:cursor-not-allowed"
      :class="{ 'opacity-30': !modelValue }"
      :disabled="disabled"
      :value="isHexColor ? modelValue : '#000000'"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <span class="text-sm text-slate-500 truncate" :title="text">{{ text }}</span>
    <Button
      v-if="modelValue"
      icon="icon-x"
      text
      size="small"
      :aria-label="`Remove the ${label.toLowerCase()}`"
      :title="`Remove the ${label.toLowerCase()}`"
      @click="emit('update:modelValue', undefined)"
    />
  </div>
</template>
