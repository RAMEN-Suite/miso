<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from "vue";
import InputText from "primevue/inputtext";
import {
  findAttribute,
  getHighlightStyle,
  renderMarker,
  toEditorAppearance,
  type AnnotationExtent,
  type ModelAnnotationShape,
  type TextAnnotationAppearance,
  type TextEditorSettings,
} from "../external";
import type { StylingCase } from "../utils/attributes";

const props = defineProps<{
  shape: ModelAnnotationShape;
  /** The text editor settings as configured (attribute refs). Annotations mapped to a native type have no preview. */
  settings: TextEditorSettings | undefined;
  /** The case to show, `undefined` for the default styling */
  selected: StylingCase | undefined;
}>();

const extent = computed<AnnotationExtent>(() => props.settings?.extent ?? "range");

const sampleFormula = ref<string>("\\frac{a}{b}");

/** The appearance as the editor reads it (property names) */
const editorAppearance = computed<TextAnnotationAppearance | undefined>(() =>
  props.settings ? toEditorAppearance(props.shape, props.settings) : undefined,
);

/** The property a math marker reads its notation from, by name */
const mathProperties = computed<string[]>(() => {
  const appearance: TextAnnotationAppearance | undefined = editorAppearance.value;
  const markers = [
    appearance?.marker,
    ...(appearance?.variants ?? []).flatMap((v) => Object.values(v.values).map((o) => o.marker)),
  ];

  return [...new Set(markers.flatMap((marker) => (marker?.kind === "math" ? [marker.property] : [])))];
});

/** The properties of the sample annotation, by name: the sample formula, and the selected case's value */
const properties = computed<Record<string, unknown>>(() => {
  const base: Record<string, unknown> = Object.fromEntries(mathProperties.value.map((name) => [name, sampleFormula.value]));
  const name: string | undefined = props.selected ? findAttribute(props.shape, props.selected.attributeRef)?.name : undefined;

  return name && props.selected ? { ...base, [name]: props.selected.value } : base;
});

/**
 * Renders the marker into its element; called on every render, since the marker is plain DOM.
 *
 * @param {Element | ComponentPublicInstance | null} element - The marker element.
 * @param {Record<string, unknown>} properties - The annotation's properties.
 */
function mountMarker(element: Element | ComponentPublicInstance | null, properties: Record<string, unknown>): void {
  if (!(element instanceof HTMLElement)) {
    return;
  }

  element.replaceChildren();
  element.removeAttribute("style");
  renderMarker(element, editorAppearance.value, properties);
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <p v-if="extent === 'blocks'" class="text-sm text-slate-500">
      Block classifications are shown as tags and lines next to their blocks, not with highlights or markers.
    </p>
    <template v-else>
      <InputText
        v-if="mathProperties.length > 0"
        v-model="sampleFormula"
        size="small"
        class="font-mono"
        placeholder="Sample LaTeX"
        aria-label="Sample LaTeX"
      />
      <div class="tiptap-editor-pane rounded border border-slate-200 px-4 py-1">
        <p class="my-2!">
          Lorem ipsum
          <template v-if="extent === 'range'">
            <span :style="getHighlightStyle(editorAppearance, properties)">dolor sit</span> amet, consectetur.
          </template>
          <template v-else> <span :ref="(element) => mountMarker(element, properties)" /> dolor sit amet, consectetur. </template>
        </p>
      </div>
    </template>
  </div>
</template>
