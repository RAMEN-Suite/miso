<script setup lang="ts">
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import { HIGHLIGHT_STYLE_KEYS, type HighlightTextStyle } from "../external";
import { withKey } from "../utils/configUpdate";
import { EMPTY_ENTRY_PT, withEmptySuggestion } from "../utils/selectEntries";

/** The CSS properties of a highlight (all keys but `kind`) */
type StyleKey = (typeof HIGHLIGHT_STYLE_KEYS)[number];

/** The MDN reference of the CSS properties, a property's page is its name in kebab case */
const MDN_CSS_URL = "https://developer.mozilla.org/docs/Web/CSS/";

/** How a CSS property is edited */
interface StyleField {
  label: string;
  /** The property's keywords (CSS specs, without global keywords like `inherit`); any other CSS value can be typed */
  options?: string[];
  isColor?: boolean;
}

const props = defineProps<{ modelValue: HighlightTextStyle | undefined }>();

const emit = defineEmits<{ "update:modelValue": [value: HighlightTextStyle | undefined] }>();

/** The editing of each CSS property; a property added to the schema is a type error here until it gets a field */
const FIELD_BY_KEY: Record<StyleKey, StyleField> = {
  color: { label: "Color", isColor: true },
  backgroundColor: { label: "Background", isColor: true },
  fontWeight: { label: "Font weight", options: ["normal", "bold", "lighter", "bolder"] },
  fontStyle: { label: "Font style", options: ["normal", "italic", "oblique"] },
  // Only the keywords of font-variant-caps, the shorthand's other groups (ligatures, numerals, ...) can be typed
  fontVariant: {
    label: "Font variant (caps)",
    options: ["normal", "small-caps", "all-small-caps", "petite-caps", "all-petite-caps", "unicase", "titling-caps"],
  },
  fontSize: {
    label: "Font size",
    options: ["xx-small", "x-small", "small", "medium", "large", "x-large", "xx-large", "xxx-large", "smaller", "larger"],
  },
  letterSpacing: { label: "Letter spacing", options: ["normal"] },
  verticalAlign: {
    label: "Vertical align",
    options: ["baseline", "sub", "super", "text-top", "text-bottom", "middle", "top", "bottom"],
  },
  // Without the deprecated `blink`; combinations like `underline overline` can be typed
  textDecorationLine: {
    label: "Decoration",
    options: ["none", "underline", "overline", "line-through", "spelling-error", "grammar-error"],
  },
  textDecorationStyle: { label: "Decoration style", options: ["solid", "double", "dotted", "dashed", "wavy"] },
  textDecorationColor: { label: "Decoration color", isColor: true },
  textDecorationThickness: { label: "Decoration thickness", options: ["auto", "from-font"] },
};

/** One field per CSS property, in the order of the schema */
const FIELDS: (StyleField & { key: StyleKey })[] = HIGHLIGHT_STYLE_KEYS.map((key) => ({ key, ...FIELD_BY_KEY[key] }));

/** The title of a field whose value the browser rejects, empty otherwise */
function invalidTitle(key: StyleKey): string {
  return isValidCssValue(key, props.modelValue?.[key]) ? "" : `Not a valid value for ${toKebabCase(key)}`;
}

/**
 * Whether the browser accepts a value for a CSS property (W3C `CSS.supports`). Only a hint: a newer value can be
 * rejected by an older browser, so the value is saved anyway.
 *
 * @param {StyleKey} key - The property.
 * @param {string | undefined} value - The CSS value.
 * @returns {boolean} `true` if valid or empty.
 */
function isValidCssValue(key: StyleKey, value: string | undefined): boolean {
  const trimmed: string = value?.trim() ?? "";

  return trimmed === "" || CSS.supports(toKebabCase(key), trimmed);
}

/**
 * Sets one CSS property. A highlight without properties is left out.
 *
 * @param {StyleKey} key - The property.
 * @param {string | undefined} value - The CSS value, empty to remove it.
 */
function setValue(key: StyleKey, value: string | undefined): void {
  const next: HighlightTextStyle | undefined = withKey(props.modelValue ?? { kind: "style" }, key, value?.trim());

  emit("update:modelValue", next && Object.keys(next).some((k) => k !== "kind") ? next : undefined);
}

/** A color for the native color input, which only takes `#rrggbb` */
function toHexColor(value: string | undefined): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
}

/** The CSS name of a property key, e.g. `textDecorationLine` -> `text-decoration-line` */
function toKebabCase(key: StyleKey): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function toMdnUrl(key: StyleKey): string {
  return `${MDN_CSS_URL}${toKebabCase(key)}`;
}
</script>

<template>
  <div class="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 items-center">
    <template v-for="field in FIELDS" :key="field.key">
      <!-- eslint-disable-next-line vuejs-accessibility/label-has-for -- Eslint config does not recognize PrimeVue's components; the controls have an aria-label -->
      <label class="text-sm text-slate-600 flex items-center gap-1">
        {{ field.label }}
        <a
          :href="toMdnUrl(field.key)"
          target="_blank"
          rel="noopener"
          class="text-xs text-slate-400 hover:text-slate-700"
          :aria-label="`${field.label} on MDN`"
          :title="`${field.label} on MDN`"
          ><i class="icon-external-link"
        /></a>
      </label>
      <div class="flex items-center gap-2">
        <template v-if="field.isColor">
          <input
            type="color"
            :aria-label="`Pick ${field.label.toLowerCase()}`"
            class="w-8 h-8 shrink-0 cursor-pointer"
            :value="toHexColor(modelValue?.[field.key])"
            :title="`Pick ${field.label.toLowerCase()}`"
            @input="setValue(field.key, ($event.target as HTMLInputElement).value)"
          />
          <InputText
            :aria-label="field.label"
            :model-value="modelValue?.[field.key] ?? ''"
            size="small"
            class="flex-1"
            placeholder="CSS color, e.g. #2563eb or rgba(0,0,0,.1)"
            :invalid="!isValidCssValue(field.key, modelValue?.[field.key])"
            :title="invalidTitle(field.key)"
            @update:model-value="setValue(field.key, $event)"
          />
        </template>
        <Select
          v-else
          :aria-label="field.label"
          :model-value="modelValue?.[field.key]"
          :options="withEmptySuggestion(field.options ?? [])"
          :pt="EMPTY_ENTRY_PT"
          editable
          size="small"
          class="flex-1"
          placeholder="CSS value"
          :invalid="!isValidCssValue(field.key, modelValue?.[field.key])"
          :title="invalidTitle(field.key)"
          @update:model-value="setValue(field.key, $event)"
        />
      </div>
    </template>
  </div>
</template>
