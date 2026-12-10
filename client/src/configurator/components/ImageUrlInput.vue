<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Textarea from "primevue/textarea";
import { isDataUrl, svgFromDataUrl, svgToDataUrl } from "../utils/iconImage";

/** The file types the file picker offers: only SVG */
const ACCEPTED_FILES = ".svg,image/svg+xml" as const;

const props = defineProps<{
  /** The image URL: a link or an embedded data URL, empty without an image */
  modelValue: string;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const fileInput = useTemplateRef<HTMLInputElement>("fileInput");

/** The markup in the SVG editor, `undefined` while it is closed */
const svgDraft = ref<string | undefined>();

/** Why the last pasted, edited or dropped image wasn't taken */
const error = ref<string | undefined>();

/** The URL this component emitted last; another value comes from outside (e.g. another element) and resets the editor */
let lastEmitted: string | undefined;

watch(
  () => props.modelValue,
  (value) => {
    if (value !== lastEmitted) {
      svgDraft.value = undefined;
      error.value = undefined;
    }
  },
);

const embedded = computed<boolean>(() => isDataUrl(props.modelValue));

/** The markup of an embedded SVG, `undefined` for links and other embedded images */
const embeddedSvg = computed<string | undefined>(() => (embedded.value ? svgFromDataUrl(props.modelValue) : undefined));

function emitUrl(url: string): void {
  lastEmitted = url;
  error.value = undefined;
  emit("update:modelValue", url);
}

/**
 * Embeds SVG markup if it is a well-formed SVG document, else shows why not.
 *
 * @param {string} markup - The markup.
 */
function embedSvg(markup: string): void {
  if (isSvgMarkup(markup)) {
    emitUrl(svgToDataUrl(markup));
  } else {
    error.value = "This is no valid SVG: it needs well-formed markup with an <svg> root element.";
  }
}

/**
 * Embeds an SVG file, other files are refused.
 *
 * @param {File} file - The file.
 */
async function embedFile(file: File): Promise<void> {
  if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
    embedSvg(await file.text());
  } else {
    error.value = `"${file.name}" can't be embedded: only SVG files are allowed.`;
  }
}

/**
 * Whether markup parses as an SVG document. Parsed as XML, so nothing in it runs.
 *
 * @param {string} markup - The markup.
 * @returns {boolean} `true` for well-formed markup with an `<svg>` root.
 */
function isSvgMarkup(markup: string): boolean {
  const parsed: Document = new DOMParser().parseFromString(markup.trim(), "image/svg+xml");

  return parsed.documentElement.localName === "svg" && parsed.getElementsByTagName("parsererror").length === 0;
}

function onDrop(event: DragEvent): void {
  const file: File | undefined = event.dataTransfer?.files[0];

  if (file) {
    void embedFile(file);
  }
}

function onFile(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file: File | undefined = input.files?.[0];

  // Reset, so the same file can be chosen again
  input.value = "";

  if (file) {
    void embedFile(file);
  }
}

/**
 * Takes pasted SVG markup from the clipboard before the single-line input strips its line breaks, which can join
 * attributes and break the markup.
 *
 * @param {ClipboardEvent} event - The paste event.
 */
function onPaste(event: ClipboardEvent): void {
  const pasted: string = event.clipboardData?.getData("text/plain") ?? "";

  if (pasted.trimStart().startsWith("<")) {
    event.preventDefault();
    embedSvg(pasted);
  }
}

function onSvgDraft(value: string | undefined): void {
  svgDraft.value = value ?? "";
  embedSvg(svgDraft.value);
}

function onText(value: string | undefined): void {
  emitUrl((value ?? "").trim());
}

function toggleSvgEditor(): void {
  svgDraft.value = svgDraft.value === undefined ? embeddedSvg.value : undefined;
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="flex items-center gap-2">
      <img v-if="modelValue" :src="modelValue" alt="" class="w-5 h-5 shrink-0" />
      <span v-if="embedded" class="flex-1 text-sm text-slate-600">Embedded image</span>
      <InputText
        v-else
        aria-label="Image URL"
        :model-value="modelValue"
        size="small"
        class="flex-1"
        :invalid="error !== undefined"
        placeholder="https://..., SVG markup or a dropped SVG file"
        @update:model-value="onText"
        @paste="onPaste"
        @dragover.prevent
        @drop.prevent="onDrop"
      />
      <Button
        v-if="embeddedSvg !== undefined"
        icon="icon-code-xml"
        text
        size="small"
        :title="svgDraft === undefined ? 'Edit the SVG markup' : 'Close the SVG markup'"
        @click="toggleSvgEditor"
      />
      <Button icon="icon-upload" text size="small" title="Embed an SVG file" @click="fileInput?.click()" />
      <Button v-if="embedded" icon="icon-x" text size="small" title="Remove the image" @click="emitUrl('')" />
      <input ref="fileInput" type="file" :accept="ACCEPTED_FILES" class="hidden" aria-label="Image file" @change="onFile" />
    </div>
    <Textarea
      v-if="svgDraft !== undefined"
      aria-label="SVG markup"
      :model-value="svgDraft"
      rows="4"
      class="font-mono text-xs"
      :invalid="error !== undefined"
      @update:model-value="onSvgDraft"
    />
    <small v-if="error" class="text-red-600">{{ error }}</small>
  </div>
</template>
