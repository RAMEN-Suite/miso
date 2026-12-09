<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Textarea from "primevue/textarea";
import { isSameValue } from "../utils/helper/helper";

/** One level of indentation, as `JSON.stringify` writes it */
const INDENT = "  ";

/**
 * The value: `null` for empty text, the parsed value for valid JSON, otherwise the text itself. Whether the value fits
 * the property (e.g. an object, not a list) is checked by the model validation of the parent, not here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Any JSON value, or the raw text while it isn't valid
const modelValue = defineModel<any>();
const props = defineProps<{
  disabled?: boolean;
  required?: boolean;
  /** The value doesn't match its property, decided by the parent */
  invalid?: boolean;
}>();

/** The text as typed, kept since unfinished JSON can't be turned back into text */
const text = ref<string>(toText(modelValue.value));

/** The text isn't valid JSON. Marked here too, since list items aren't validated one by one by the parent. */
const hasSyntaxError = computed<boolean>(() => !parseText(text.value).valid);

// Changes from outside (e.g. a reverted value, another node) replace the text; the own input already matches it
watch(modelValue, (value: unknown) => {
  if (!isSameValue(value, parseText(text.value).value)) {
    text.value = toText(value);
  }
});

/**
 * Formats valid JSON when the field is left.
 *
 * @returns {void} This function does not return any value.
 */
function handleBlur(): void {
  const { value, valid } = parseText(text.value);

  if (valid && value !== null) {
    text.value = toText(value);
  }
}

/**
 * Keeps the text and sets the value it stands for.
 *
 * @param {string | undefined} input - The text of the field.
 * @returns {void} This function does not return any value.
 */
function handleInput(input: string | undefined): void {
  text.value = input ?? "";
  modelValue.value = parseText(text.value).value;
}

/**
 * Starts a new line with the indentation of the current one, one level deeper after `{` or `[`. Between a bracket and
 * its closing one (`{|}`), the closing bracket moves to its own line.
 *
 * @param {KeyboardEvent} event - The keydown event of the Enter key.
 * @returns {void} This function does not return any value.
 */
function handleEnter(event: KeyboardEvent): void {
  const textarea = event.target as HTMLTextAreaElement;
  const { selectionStart, selectionEnd, value } = textarea;
  const lineStart: number = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const indent: string = /^[ \t]*/.exec(value.slice(lineStart))?.[0] ?? "";
  const before: string = value.slice(lineStart, selectionStart).trimEnd().at(-1) ?? "";
  const after: string = value.slice(selectionEnd).trimStart().at(0) ?? "";
  const opens: boolean = before === "{" || before === "[";
  const closes: boolean = (before === "{" && after === "}") || (before === "[" && after === "]");
  const inner: string = `\n${indent}${opens ? INDENT : ""}`;

  event.preventDefault();
  textarea.setRangeText(closes ? `${inner}\n${indent}` : inner, selectionStart, selectionEnd, "end");

  if (closes) {
    textarea.selectionStart = textarea.selectionEnd = selectionStart + inner.length;
  }

  // As an input event, so the field also resizes
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The value of a text and whether it is valid JSON.
 *
 * @param {string} input - The text.
 * @returns {{ value: unknown; valid: boolean }} `null` for empty text, the parsed value, or the text itself if it isn't
 *   valid JSON.
 */
function parseText(input: string): { value: unknown; valid: boolean } {
  if (input.trim() === "") {
    return { value: null, valid: true };
  }

  try {
    return { value: JSON.parse(input), valid: true };
  } catch {
    return { value: input, valid: false };
  }
}

/**
 * The text of a value: pretty-printed JSON, a string (text that isn't valid JSON) as it is.
 *
 * @param {unknown} value - The value.
 * @returns {string} The text, empty for no value.
 */
function toText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  } else if (typeof value === "string") {
    return value;
  } else {
    return JSON.stringify(value, null, 2);
  }
}
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/form-control-has-label -- The label is inside the parent component -->
  <Textarea
    :model-value="text"
    :disabled="props.disabled"
    :required="props.required"
    :invalid="props.invalid || hasSyntaxError"
    size="small"
    class="w-full json-field"
    rows="3"
    auto-resize
    spellcheck="false"
    @update:model-value="handleInput"
    @keydown.enter.exact="handleEnter"
    @blur="handleBlur"
  />
</template>

<style scoped>
.json-field {
  font-family: monospace;
  tab-size: 2;
  max-height: 12rem;
  overflow: auto;
}
</style>
