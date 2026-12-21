<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import SelectButton from "primevue/selectbutton";
import ToggleButton from "primevue/togglebutton";
import { HIGHLIGHT_STYLE_KEYS, type HighlightTextStyle } from "../external";
import { withKey } from "../utils/configUpdate";
import ColorPickInput from "./ColorPickInput.vue";

/** The CSS properties of a highlight (all keys but `kind`) */
type StyleKey = (typeof HIGHLIGHT_STYLE_KEYS)[number];

/** An option of a row of named steps; {@linkcode NORMAL} removes the key, so the default applies */
interface Choice {
  label: string;
  value: string;
}

/** A row of named steps for one CSS property */
interface ChoiceRow {
  label: string;
  key: StyleKey;
  choices: Choice[];
}

/** A button that sets one CSS property to one value */
interface Toggle {
  label: string;
  key: StyleKey;
  value: string;
}

const props = defineProps<{ modelValue: HighlightTextStyle | undefined }>();

const emit = defineEmits<{ "update:modelValue": [value: HighlightTextStyle | undefined] }>();

/** The value of the "Normal" options; `withKey` removes a key set to it */
const NORMAL = "";

/** The CSS values behind the plain words: CSS keywords, except the spacing step, which is our choice */
const TEXT_CHOICES: ChoiceRow[] = [
  {
    label: "Size",
    key: "fontSize",
    choices: [
      { label: "Smaller", value: "smaller" },
      { label: "Normal", value: NORMAL },
      { label: "Larger", value: "larger" },
    ],
  },
  {
    label: "Position",
    key: "verticalAlign",
    choices: [
      { label: "Normal", value: NORMAL },
      { label: "Raised", value: "super" },
      { label: "Lowered", value: "sub" },
    ],
  },
  {
    label: "Spacing",
    key: "letterSpacing",
    choices: [
      { label: "Normal", value: NORMAL },
      { label: "Wide", value: "0.1em" },
    ],
  },
];

const TEXT_TOGGLES: Toggle[] = [
  { label: "Bold", key: "fontWeight", value: "bold" },
  { label: "Italic", key: "fontStyle", value: "italic" },
  { label: "Small caps", key: "fontVariant", value: "small-caps" },
];

/** The kinds of lines, combinable; the CSS value lists them separated by spaces */
const LINE_KINDS: Choice[] = [
  { label: "Underline", value: "underline" },
  { label: "Overline", value: "overline" },
  { label: "Strike-through", value: "line-through" },
];

/** Solid is the default, so it removes the key */
const LINE_STYLE: ChoiceRow = {
  label: "Style",
  key: "textDecorationStyle",
  choices: [
    { label: "Solid", value: NORMAL },
    { label: "Double", value: "double" },
    { label: "Dotted", value: "dotted" },
    { label: "Dashed", value: "dashed" },
    { label: "Wavy", value: "wavy" },
  ],
};

/** The words of the line value; `none` and other keywords (e.g. typed in the CSS view) included */
const lineWords = computed<string[]>(() => props.modelValue?.textDecorationLine?.split(/\s+/) ?? []);

/** The line kinds that are set */
const lineKinds = computed<string[]>(() =>
  LINE_KINDS.map((kind) => kind.value).filter((value) => lineWords.value.includes(value)),
);

/** Style and color of a line do nothing without one */
const hasLine = computed<boolean>(() => lineKinds.value.length > 0);

/** The line value if it has keywords the kind buttons don't cover */
const customLine = computed<string | undefined>(() => {
  const known: string[] = [...LINE_KINDS.map((kind) => kind.value), "none"];

  return lineWords.value.some((word) => !known.includes(word)) ? props.modelValue?.textDecorationLine : undefined;
});

/**
 * The value of a toggle's property if it is another one than the toggle sets, e.g. a font weight of 600.
 *
 * @param {Toggle} toggle - The toggle.
 * @returns {string | undefined} The value.
 */
function customToggleValueOf(toggle: Toggle): string | undefined {
  const value: string | undefined = props.modelValue?.[toggle.key];

  return value !== undefined && value !== toggle.value ? value : undefined;
}

/**
 * The option a row of named steps shows as chosen: the matching one, "Normal" without a value, none for a custom value.
 *
 * @param {ChoiceRow} row - The row.
 * @returns {string | undefined} The value of the chosen option, `undefined` for a custom value.
 */
function selectedChoiceOf(row: ChoiceRow): string | undefined {
  const value: string = props.modelValue?.[row.key] ?? NORMAL;

  return row.choices.some((choice) => choice.value === value) ? value : undefined;
}

/**
 * The look an option gives, for its button label, e.g. an italic "Italic".
 *
 * @param {StyleKey} key - The property.
 * @param {string} value - The option's CSS value, {@linkcode NORMAL} for none.
 * @returns {CSSProperties} The inline style.
 */
function sampleStyleOf(key: StyleKey, value: string): CSSProperties {
  if (value === NORMAL) {
    return {};
  } else if (key === "verticalAlign") {
    // A lone word in a button has no line to be raised or lowered against, so it is shifted instead
    return { position: "relative", top: value === "super" ? "-0.3em" : "0.3em" };
  } else {
    return { [key]: value };
  }
}

/** Sets the line kinds, in the order of the buttons; none removes the line */
function setLineKinds(values: string[] | null | undefined): void {
  setValue(
    "textDecorationLine",
    LINE_KINDS.map((kind) => kind.value)
      .filter((value) => values?.includes(value))
      .join(" "),
  );
}

/**
 * Sets one CSS property. A highlight without properties is left out.
 *
 * @param {StyleKey} key - The property.
 * @param {string | undefined} value - The CSS value, empty to remove it.
 */
function setValue(key: StyleKey, value: string | undefined): void {
  const next: HighlightTextStyle | undefined = withKey(props.modelValue ?? { kind: "style" }, key, value);

  emit("update:modelValue", next && Object.keys(next).some((k) => k !== "kind") ? next : undefined);
}
</script>

<template>
  <!-- Each row: label, control, and a note for a value the controls can't show (e.g. typed in the CSS view) -->
  <div class="flex flex-col gap-4">
    <!-- eslint-disable vuejs-accessibility/label-has-for -- Eslint config does not recognize PrimeVue's components; the controls have an aria-label -->
    <section class="flex flex-col gap-2">
      <h5 class="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
        <i class="icon-type text-sm" />Text
      </h5>
      <div class="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-2 items-center">
        <label class="text-sm text-slate-600">Color</label>
        <ColorPickInput
          :model-value="modelValue?.color"
          label="Text color"
          empty-label="Like the text around"
          @update:model-value="setValue('color', $event)"
        />

        <label class="text-sm text-slate-600">Style</label>
        <div class="flex flex-wrap items-center gap-2">
          <ToggleButton
            v-for="toggle in TEXT_TOGGLES"
            :key="toggle.key"
            :model-value="modelValue?.[toggle.key] === toggle.value"
            :on-label="toggle.label"
            :off-label="toggle.label"
            :aria-label="toggle.label"
            size="small"
            @update:model-value="setValue(toggle.key, $event ? toggle.value : undefined)"
          >
            <span :style="sampleStyleOf(toggle.key, toggle.value)">{{ toggle.label }}</span>
          </ToggleButton>
          <template v-for="toggle in TEXT_TOGGLES" :key="`custom-${toggle.key}`">
            <span v-if="customToggleValueOf(toggle)" class="text-xs text-slate-500">
              {{ toggle.label }}: Custom ({{ customToggleValueOf(toggle) }})
            </span>
          </template>
        </div>

        <template v-for="row in TEXT_CHOICES" :key="row.key">
          <label class="text-sm text-slate-600">{{ row.label }}</label>
          <div class="flex flex-wrap items-center gap-2">
            <SelectButton
              :model-value="selectedChoiceOf(row)"
              :aria-label="row.label"
              :options="row.choices"
              option-label="label"
              option-value="value"
              :allow-empty="false"
              size="small"
              @update:model-value="setValue(row.key, $event)"
            >
              <template #option="{ option }">
                <span :style="sampleStyleOf(row.key, option.value)">{{ option.label }}</span>
              </template>
            </SelectButton>
            <span v-if="selectedChoiceOf(row) === undefined" class="text-xs text-slate-500">
              Custom ({{ modelValue?.[row.key] }})
            </span>
          </div>
        </template>
      </div>
    </section>

    <section class="flex flex-col gap-2">
      <h5 class="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
        <i class="icon-paint-bucket text-sm" />Background
      </h5>
      <div class="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-2 items-center">
        <label class="text-sm text-slate-600">Color</label>
        <ColorPickInput
          :model-value="modelValue?.backgroundColor"
          label="Background color"
          empty-label="None"
          @update:model-value="setValue('backgroundColor', $event)"
        />
      </div>
    </section>

    <section class="flex flex-col gap-2">
      <h5 class="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
        <i class="icon-underline text-sm" />Line
      </h5>
      <div class="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-2 items-center">
        <label class="text-sm text-slate-600">Kind</label>
        <div class="flex flex-wrap items-center gap-2">
          <SelectButton
            :model-value="lineKinds"
            aria-label="Line kind"
            :options="LINE_KINDS"
            option-label="label"
            option-value="value"
            multiple
            size="small"
            @update:model-value="setLineKinds"
          >
            <template #option="{ option }">
              <span :style="sampleStyleOf('textDecorationLine', option.value)">{{ option.label }}</span>
            </template>
          </SelectButton>
          <span v-if="customLine" class="text-xs text-slate-500">Custom ({{ customLine }})</span>
        </div>

        <label class="text-sm text-slate-600">{{ LINE_STYLE.label }}</label>
        <div class="flex flex-wrap items-center gap-2">
          <SelectButton
            :model-value="selectedChoiceOf(LINE_STYLE)"
            aria-label="Line style"
            :options="LINE_STYLE.choices"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            :disabled="!hasLine"
            size="small"
            @update:model-value="setValue(LINE_STYLE.key, $event)"
          >
            <!-- A drawn sample instead of the style's name, which is in the tooltip; struck through, so it sits in the middle -->
            <template #option="{ option }">
              <span
                class="inline-block w-8 leading-3"
                :title="option.label"
                :style="{
                  textDecorationLine: 'line-through',
                  textDecorationStyle: option.value === NORMAL ? 'solid' : option.value,
                  textDecorationThickness: '2px',
                }"
                >&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span
              >
            </template>
          </SelectButton>
          <span v-if="selectedChoiceOf(LINE_STYLE) === undefined" class="text-xs text-slate-500">
            Custom ({{ modelValue?.textDecorationStyle }})
          </span>
        </div>

        <label class="text-sm text-slate-600">Color</label>
        <ColorPickInput
          :model-value="modelValue?.textDecorationColor"
          label="Line color"
          empty-label="Like the text"
          :disabled="!hasLine"
          @update:model-value="setValue('textDecorationColor', $event)"
        />
      </div>
    </section>
    <!-- eslint-enable vuejs-accessibility/label-has-for -->
  </div>
</template>
