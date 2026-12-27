import { ref, shallowRef, triggerRef, watch } from "vue";
import { Annotation, ContentNode } from "../models/types";
import { type Editor, getSchema } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { useFilterStore } from "./filter";
import { useEditorSettingsStore } from "./editorSettings";
import {
  type BlockClassificationRange,
  type ExtensionOptions,
  type IncompleteStructuralNode,
  type SpecialCharacterGroup,
  type StandoffParseIssue,
  type TextEditor,
  type TextEditorContent,
  type TextEditorRequest,
  type TextEditorState,
  type ToCItem,
  createExtensions,
  createTextEditor,
  resolveSpecialCharacterGroups,
} from "../editors/text/src";
import { BUILTIN_SPECIAL_CHARACTER_GROUPS } from "../editors/text/src/config/specialCharacters";
import { useConfigStore } from "./config";

const { selectedOptions } = useFilterStore();
const { settings } = useEditorSettingsStore();
const { getTextAnnotationAppearance, getAnnotationShortcuts, getModelContext, setEditorContentType } = useConfigStore();

/** The editor of the opened text */
const textEditor = shallowRef<TextEditor | null>(null);
/**
 * The editor's Tiptap instance, for host code that still calls Tiptap directly. Triggered on every transaction, so
 * computeds that read its state update.
 */
const tiptap = shallowRef<Editor | null>(null);

const initialStructuralAnnotations = ref<Map<string, Annotation>>();
const initialAnnotations = ref<Map<string, Annotation>>();

// Shallow: the editor replaces these on change, so only the references need to be reactive
const tableOfContent = shallowRef<ToCItem[]>([]);
/** The ToC keys of the blocks the selection touches. */
const activeBlockKeys = shallowRef<ReadonlySet<string>>(new Set());
/** The structural nodes that lack required or valid values, updated with every document change. */
const incompleteStructuralNodes = shallowRef<IncompleteStructuralNode[]>([]);
const blockClassificationRanges = ref<BlockClassificationRange[]>([]);
/** The groups of the special characters picker, from `editors.text.specialCharacters`. Built per editor. */
const specialCharacterGroups = shallowRef<SpecialCharacterGroup[]>([]);
// Built on first use by `getEditorSchema`. The node types don't depend on the config, so it never goes stale.
let editorSchema: Schema | null = null;

watch(selectedOptions, (newVal) => textEditor.value?.commands.setFilter(newVal));

watch(settings, (newVal) => textEditor.value?.commands.setDisplaySettings(newVal), { deep: true });

/**
 * Builds the groups of the special characters picker from the config and logs the warnings about them.
 *
 * @returns {SpecialCharacterGroup[]} The groups, in the configured order.
 */
function buildSpecialCharacterGroups(): SpecialCharacterGroup[] {
  const { groups, warnings } = resolveSpecialCharacterGroups(
    getModelContext().config.editors.text.specialCharacters,
    BUILTIN_SPECIAL_CHARACTER_GROUPS,
  );

  warnings.forEach((warning) => console.warn(`Miso config: editors.text.specialCharacters: ${warning}`));

  return groups;
}

function destroyTiptap(): void {
  textEditor.value?.destroy();
  textEditor.value = null;
  tiptap.value = null;
}

/**
 * Returns the ProseMirror schema of the text editor, e.g. to parse a document without creating an editor.
 *
 * @returns {Schema} The schema, built once and reused.
 */
function getEditorSchema(): Schema {
  editorSchema ??= getSchema(createExtensions({ getAppearance: getTextAnnotationAppearance }));

  return editorSchema;
}

/**
 * Passes a request of the editor to the handler the caller of {@linkcode initializeTiptap} gave for it.
 *
 * @param {TextEditorRequest} request - The request.
 * @param {Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut">} editorHandlers - The handlers.
 * @returns {void} This function does not return any value.
 */
function handleRequest(
  request: TextEditorRequest,
  editorHandlers: Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut">,
): void {
  if (request.type === "editLineBreak") {
    editorHandlers.onHardBreakMarkerClick?.(request.uuid);
  } else {
    editorHandlers.onAnnotationShortcut?.(request.shapeRef);
  }
}

/**
 * Whether the opened text or its annotations differ from the last loaded or saved state.
 *
 * @returns {boolean} `true` if there are unsaved changes, `false` otherwise or without an editor.
 */
function hasUnsavedChanges(): boolean {
  return textEditor.value?.state.isDirty() ?? false;
}

/**
 * Creates the editor of the opened text from its standoff document. The editor offers the annotation shapes of the
 * text's Content type (see `setEditorContentType`).
 *
 * @param {ContentNode} textNode - The Content node of the opened text.
 * @param {TextEditorContent} standoffObject - The text and its annotations as fetched from the API.
 * @param {Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut">} editorHandlers -
 *   What happens on a click on a line break's `¬` and on the configured annotation shortcuts. Passed in since they
 *   open modals, which needs a component's setup.
 * @returns {StandoffParseIssue[]} The problems found while parsing. Empty when the document was parsed cleanly.
 */
function initializeTiptap(
  textNode: ContentNode,
  standoffObject: TextEditorContent,
  editorHandlers: Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut"> = {},
): StandoffParseIssue[] {
  // Before the editor is created, since it initializes the filter it starts with
  setEditorContentType(textNode);

  // The editor of a previously opened text would otherwise keep its listeners
  destroyTiptap();

  const editor: TextEditor = createTextEditor({
    content: standoffObject,
    settings: {
      getAppearance: getTextAnnotationAppearance,
      annotationShortcuts: getAnnotationShortcuts(),
      filter: selectedOptions.value,
      displaySettings: settings.value,
    },
    onRequest: (request: TextEditorRequest) => handleRequest(request, editorHandlers),
  });

  editor.on("create", syncDocumentData);
  editor.on("update", syncDocumentData);
  editor.on("selectionUpdate", () => (activeBlockKeys.value = editor.state.getActiveBlockKeys()));
  editor.on("resize", () => (blockClassificationRanges.value = editor.state.getBlockClassificationRanges()));
  editor.on("transaction", triggerTiptap);

  initialAnnotations.value = editor.state.getSavedAnnotations();
  initialStructuralAnnotations.value = editor.state.getSavedStructuralAnnotations();
  specialCharacterGroups.value = buildSpecialCharacterGroups();

  textEditor.value = editor;
  tiptap.value = editor.tiptap;

  return [...editor.state.parseIssues];
}

function resetToInitialState(): void {
  textEditor.value?.commands.reset();
}

/**
 * Makes the editor's current document the last saved one and resets the undo history, so undo can't bring back the
 * statuses from before the save.
 *
 * @returns {void} This function does not return any value.
 */
function setNewInitialDocState(): void {
  textEditor.value?.commands.setSavedState();
}

/** Takes over the data the editor derives from its document. */
function syncDocumentData(): void {
  const state: TextEditorState | undefined = textEditor.value?.state;

  if (!state) {
    return;
  }

  tableOfContent.value = state.getToC();
  activeBlockKeys.value = state.getActiveBlockKeys();
  incompleteStructuralNodes.value = state.getIncompleteStructuralNodes();
  blockClassificationRanges.value = state.getBlockClassificationRanges();
}

/**
 * Re-runs what reads the Tiptap instance's state. Two animation frames later, as Tiptap's Vue binding does, so the
 * view's DOM is up to date.
 */
function triggerTiptap(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => triggerRef(tiptap)));
}

export function useTiptapStore() {
  return {
    activeBlockKeys,
    textEditor,
    initialAnnotations,
    initialStructuralAnnotations,
    blockClassificationRanges,
    incompleteStructuralNodes,
    specialCharacterGroups,
    tiptap,
    tableOfContent,
    destroyTiptap,
    getEditorSchema,
    hasUnsavedChanges,
    initializeTiptap,
    resetToInitialState,
    setNewInitialState: setNewInitialDocState,
  };
}
