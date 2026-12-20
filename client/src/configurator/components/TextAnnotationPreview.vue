<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from "vue";
import InputText from "primevue/inputtext";
import {
  getHighlightStyle,
  renderMarker,
  toEditorAppearance,
  type AnnotationExtent,
  type ModelAnnotationShape,
  type TextAnnotationAppearance,
  type TextEditorSettings,
} from "../external";

/** A line of the preview: the annotation with some property values */
interface PreviewRow {
  label: string;
  properties: Record<string, unknown>;
}

const props = defineProps<{
  shape: ModelAnnotationShape;
  /** The text editor settings as configured (attribute refs). Annotations mapped to a native type have no preview. */
  settings: TextEditorSettings | undefined;
}>();

const extent = computed<AnnotationExtent>(() => props.settings?.extent ?? "range");

const annotatedText = ref<string>("dolor sit");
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

/** The type's own appearance, then one line per configured variant value */
const rows = computed<PreviewRow[]>(() => {
  const base: Record<string, unknown> = Object.fromEntries(mathProperties.value.map((name) => [name, sampleFormula.value]));
  const variantRows: PreviewRow[] = (editorAppearance.value?.variants ?? []).flatMap((variant) =>
    Object.keys(variant.values).map((value) => ({
      label: `${variant.property} = ${value}`,
      properties: { ...base, [variant.property]: value },
    })),
  );

  return [{ label: "Without matching variant", properties: base }, ...variantRows];
});

/**
 * Renders the marker of a line into its element; called on every render, since the marker is plain DOM.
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
      <div class="flex flex-wrap gap-2">
        <InputText
          v-if="extent === 'range'"
          v-model="annotatedText"
          size="small"
          class="flex-1"
          placeholder="Annotated text"
          aria-label="Annotated text"
        />
        <InputText
          v-if="mathProperties.length > 0"
          v-model="sampleFormula"
          size="small"
          class="flex-1 font-mono"
          placeholder="Sample LaTeX"
          aria-label="Sample LaTeX"
        />
      </div>
      <div class="tiptap-editor-pane rounded border border-slate-200 px-4 py-1">
        <!-- The label below the line, so the preview fits a narrow column -->
        <div v-for="row in rows" :key="row.label" class="flex flex-col py-1">
          <p class="my-0!">
            Lorem ipsum
            <template v-if="extent === 'range'">
              <span :style="getHighlightStyle(editorAppearance, row.properties)">{{ annotatedText }}</span> amet, consectetur.
            </template>
            <template v-else>
              <span :ref="(element) => mountMarker(element, row.properties)" /> dolor sit amet, consectetur.
            </template>
          </p>
          <small class="text-slate-500 truncate" :title="row.label">{{ row.label }}</small>
        </div>
      </div>
    </template>
  </div>
</template>
