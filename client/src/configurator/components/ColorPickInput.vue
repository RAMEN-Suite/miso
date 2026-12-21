<script setup lang="ts">
import { computed } from "vue";
import Button from "primevue/button";

/** A CSS color as the native picker takes it, plus the opacity it can't show */
interface PickerColor {
  /** `#rrggbb` */
  hex: string;
  /** 0 to 1 */
  alpha: number;
}

/** The swatch of a color the picker can't show (beyond sRGB): neutral, so it doesn't pass for the value */
const NEUTRAL_SWATCH = "#94a3b8";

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

const pickerColor = computed<PickerColor | undefined>(() => toPickerColor(props.modelValue));

const text = computed<string>(() => {
  if (!props.modelValue) {
    return props.emptyLabel;
  } else if (isHexColor.value) {
    return props.modelValue;
  } else {
    return `Custom (${props.modelValue})`;
  }
});

/** Emits the picked color; an opacity of the previous color is kept as `#rrggbbaa` */
function onPick(event: Event): void {
  const hex: string = (event.target as HTMLInputElement).value;
  const alpha: number = pickerColor.value?.alpha ?? 1;

  if (alpha < 1) {
    emit(
      "update:modelValue",
      `${hex}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, "0")}`,
    );
  } else {
    emit("update:modelValue", hex);
  }
}

/**
 * Converts any CSS color the browser knows (`hsl(...)`, names, ...) for the native picker. A canvas serializes its fill
 * style as `#rrggbb`, or as `rgba(r, g, b, a)` with an opacity (HTML canvas spec).
 *
 * @param {string | undefined} value - The CSS color.
 * @returns {PickerColor | undefined} The color, `undefined` if it is no color or in a color space beyond sRGB.
 */
function toPickerColor(value: string | undefined): PickerColor | undefined {
  const context: CanvasRenderingContext2D | null = document.createElement("canvas").getContext("2d");

  if (!value || !context || !CSS.supports("color", value)) {
    return undefined;
  }

  context.fillStyle = value;
  const style: string = context.fillStyle;
  const rgba: RegExpMatchArray | null = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(style);

  if (/^#[0-9a-f]{6}$/i.test(style)) {
    return { hex: style, alpha: 1 };
  } else if (rgba) {
    const hex: string = rgba
      .slice(1, 4)
      .map((channel) => Number(channel).toString(16).padStart(2, "0"))
      .join("");

    return { hex: `#${hex}`, alpha: Number(rgba[4]) };
  } else {
    return undefined;
  }
}
</script>

<template>
  <div class="flex items-center gap-2 min-w-0">
    <input
      type="color"
      :aria-label="label"
      :title="label"
      class="w-8 h-8 shrink-0 cursor-pointer disabled:cursor-not-allowed"
      :class="{ 'opacity-30': !pickerColor }"
      :style="pickerColor && pickerColor.alpha < 1 ? { opacity: Math.max(pickerColor.alpha, 0.3) } : undefined"
      :disabled="disabled"
      :value="pickerColor?.hex ?? (modelValue ? NEUTRAL_SWATCH : '#000000')"
      @input="onPick"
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
