import { ref, shallowRef, watch } from "vue";
import { Annotation, ContentNode } from "../models/types";
import { Editor } from "@tiptap/vue-3";
import { Editor as TiptapEditor } from "@tiptap/core";
import { Node, Schema } from "@tiptap/pm/model";
import { cloneDeep } from "../utils/helper/helper";
import { useFilterStore } from "./filter";
import { useEventListener } from "@vueuse/core";
import { type Extensions, getSchema } from "@tiptap/core";
import { useEditorSettingsStore } from "./editorSettings";
import { Slice } from "@tiptap/pm/model";
import { EditorView } from "@tiptap/pm/view";
import { history } from "prosemirror-history";
import {
  type BlockClassificationRange,
  type ExtensionOptions,
  type IncompleteStructuralNode,
  type SpecialCharacterGroup,
  type StandoffParseIssue,
  type ToCItem,
  StandoffConverter,
  buildDocStructure,
  collectInlineAnnotations,
  createExtensions,
  findIncompleteStructuralNodes,
  getBlockClassificationRanges,
  getBlockKeysBetween,
  getVisibleDocRange,
  pastedSliceToRawText,
  resolveSpecialCharacterGroups,
} from "../editors/text/src";
import { BUILTIN_SPECIAL_CHARACTER_GROUPS } from "../editors/text/src/config/specialCharacters";
import { useConfigStore } from "./config";

const { selectedOptions } = useFilterStore();
const { settings } = useEditorSettingsStore();
const { getTextAnnotationAppearance, getAnnotationShortcuts, getModelContext, setEditorContentType } = useConfigStore();

const tiptap = shallowRef<Editor | null>(null);

const initialStructuralAnnotations = ref<Map<string, Annotation>>();
const initialAnnotations = ref<Map<string, Annotation>>();
let initialDoc: ReturnType<Editor["getJSON"]> | null = null;
let initialPlainText: string | null = null;
let resizeObserver: ResizeObserver | null = null;

// Shallow: items are frozen and reused across transactions, so only the array reference needs to be reactive
const tableOfContent = shallowRef<ToCItem[]>([]);
/** The ToC keys of the blocks the selection touches. */
const activeBlockKeys = shallowRef<ReadonlySet<string>>(new Set());
// Recreated per editor, so a newly loaded text (or changed config) never reuses stale items
let tocItemCache = new WeakMap<Node, ToCItem>();
/** The structural nodes that lack required or valid values, updated with every document change. */
const incompleteStructuralNodes = shallowRef<IncompleteStructuralNode[]>([]);
const blockClassificationRanges = ref<BlockClassificationRange[]>([]);
/** The groups of the special characters picker, from `editors.text.specialCharacters`. Built per editor. */
const specialCharacterGroups = shallowRef<SpecialCharacterGroup[]>([]);
// Built on first use by `getEditorSchema`. The node types don't depend on the config, so it never goes stale.
let editorSchema: Schema | null = null;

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
 * Recomputes the visible doc range and redraws the annotation decorations for it.
 */
function updateViewportDecorations(): void {
  if (!tiptap.value) {
    return;
  }

  const { from, to } = getVisibleDocRange(tiptap.value.view);

  tiptap.value?.commands.applyViewportUpdates({ from, to });
}

/**
 * Checks whether the editor state has diverged from its last saved snapshot.
 *
 * Compares, in order: plain text content (fast path), the full JSON document
 * structure, the number of annotations, and whether any annotation has been
 * modified. Returns `true` as soon as any difference is detected.
 *
 * @returns {boolean} `true` if there are unsaved changes, `false` otherwise.
 */
function hasUnsavedChanges(): boolean {
  // TODO: Check if any modal/annotation form is openend or in edit mode. Do later

  // Compare plain text
  if (tiptap.value?.state.doc.textContent !== initialPlainText) {
    console.log("Text has changed.");
    return true;
  }

  // Compare docs. Maybe a bit slow on longer texts, but most cases are probably catched by plain text comparison
  if (JSON.stringify(tiptap.value?.getJSON()) !== JSON.stringify(initialDoc)) {
    console.log("Doc has changed.");
    return true;
  }

  const annotations: Map<string, Annotation> = tiptap.value ? collectInlineAnnotations(tiptap.value.state) : new Map();

  // Compare annotations size
  if (initialAnnotations.value?.size !== annotations.size) {
    console.log("Annotation size has changed.");
    return true;
  }

  // Compare annotations status (modified -> something has been changed, not need to deep compare)
  if (
    annotations
      .values()
      .some(
        (a) =>
          a.status !== "unchanged" ||
          a.nodes.some((node) => node.status !== "unchanged") ||
          a.relations.some((relation) => relation.status !== "unchanged"),
      )
  ) {
    console.log("Some annotations were modified");
    return true;
  }

  return false;
}

/**
 * Parses the given standoff document and creates the tiptap editor from it. The editor offers the annotation shapes of
 * the text's Content type (see `setEditorContentType`).
 *
 * @param {ContentNode} textNode - The Content node of the opened text.
 * @param {{ text: string; annotations: Annotation[] }} standoffObject - The text and its annotations as fetched from the API.
 * @param {Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut">} editorHandlers -
 *   What happens on a click on a line break's `¬` and on the configured annotation shortcuts. Passed in since they
 *   open modals, which needs a component's setup.
 * @returns {StandoffParseIssue[]} The problems found while parsing. Empty when the document was parsed cleanly.
 */
function initializeTiptap(
  textNode: ContentNode,
  standoffObject: { text: string; annotations: Annotation[] },
  editorHandlers: Pick<ExtensionOptions, "onHardBreakMarkerClick" | "onAnnotationShortcut"> = {},
): StandoffParseIssue[] {
  setEditorContentType(textNode);

  // The editor of a previously opened text would otherwise keep its listeners
  destroyTiptap();

  const extensions: Extensions = createExtensions({
    getAppearance: getTextAnnotationAppearance,
    annotationShortcuts: getAnnotationShortcuts(),
    ...editorHandlers,
  });

  const converter: StandoffConverter = new StandoffConverter(standoffObject, getSchema(extensions));
  const { tipTapJson, annotations, structuralAnnotations, issues } = converter.getData();

  setAnnotations({ annotations, structuralAnnotations });

  tocItemCache = new WeakMap();
  specialCharacterGroups.value = buildSpecialCharacterGroups();

  tiptap.value = new Editor({
    content: tipTapJson,
    extensions,
    autofocus: "start",
    editorProps: {
      attributes: {
        class: "tiptap-editor-pane",
      },
      transformPasted: (slice: Slice, view: EditorView): Slice => pastedSliceToRawText(slice, view.state.schema),
      // Allow only dropping text from outside (move = `false`), no internal drag around (needs annotation handling)
      handleDrop: (_view: EditorView, _event: DragEvent, _slice: Slice, moved: boolean): boolean => moved,
    },
    onCreate: ({ editor }) => {
      // Needs to be initialized after creation since full text is needed to calculate visible range
      initializeDecorationView(annotations);

      // Push initial block-decoration settings now that the full doc exists.
      editor.commands.setBlockDecorationSettings(settings.value);

      // This is done in the hook since it has more context than just the raw JSON from the converter.
      // TODO: Might be worth to refactor later, keep in mind
      initialDoc = editor.getJSON();
      initialPlainText = editor.state.doc.textContent;

      initializeEventListeners(editor);

      updateTableOfContent(editor.state.doc);
      updateActiveBlockKeys(editor);
      updateIncompleteStructuralNodes(editor.state.doc);
      computeBlockClassificationRanges(tiptap.value);
    },
    onUpdate: ({ editor }) => {
      updateTableOfContent(editor.state.doc);
      // Splits and merges change the blocks around an unmoved cursor
      updateActiveBlockKeys(editor);
      updateIncompleteStructuralNodes(editor.state.doc);
      computeBlockClassificationRanges(tiptap.value);
    },
    onSelectionUpdate: ({ editor }) => {
      updateActiveBlockKeys(editor);
    },
    onDestroy: () => {
      resizeObserver?.disconnect();
      resizeObserver = null;
    },
  });

  return issues;
}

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

function computeBlockClassificationRanges(editor: TiptapEditor | null): void {
  blockClassificationRanges.value = editor ? getBlockClassificationRanges(editor.state.doc) : [];
}

function initializeEventListeners(editor: TiptapEditor): void {
  const scrollContainer: HTMLElement | null | undefined = editor.view.dom.parentElement;

  // TODO: Should this maybe moved directly to the plugin?
  useEventListener(scrollContainer, "scroll", () => updateViewportDecorations());

  resizeObserver = new ResizeObserver(() => {
    computeBlockClassificationRanges(editor);
    updateViewportDecorations();
  });
  resizeObserver.observe(editor.view.dom);

  if (scrollContainer) {
    resizeObserver.observe(scrollContainer);
  }
}

function initializeDecorationView(annotations: Map<string, Annotation>): void {
  if (!tiptap.value) {
    console.error("Could not initialize decorations since no tiptap instance was found");
    return;
  }
  const { from, to } = getVisibleDocRange(tiptap.value.view);

  tiptap.value?.commands.initializeDecorations(annotations, selectedOptions.value, from, to);
}

// TODO: Shouldn't this be in the filter? Circular depenency though :/ fix on architecure rewrite
// (or not at all)
watch(selectedOptions, (newVal) => {
  if (!tiptap.value) {
    return;
  }

  tiptap.value.commands.applyFilterUpdates(newVal);
});

// Re-apply outline/pill decorations whenever the user toggles a view setting.
watch(
  settings,
  (newVal) => {
    if (!tiptap.value) {
      return;
    }

    tiptap.value.commands.setBlockDecorationSettings(newVal);

    if (newVal.documentStructures) {
      tiptap.value.commands.showInvisibleCharacters();
    } else {
      tiptap.value.commands.hideInvisibleCharacters();
    }
  },
  { deep: true },
);

function resetToInitialState(): void {
  // Not the plain text: it is "" for an empty text, which must be resettable too
  if (!tiptap.value || !initialDoc || !initialAnnotations.value || !initialStructuralAnnotations.value) {
    return;
  }

  // setContent goes through TipTap's dispatchTransaction, keeping internal state in sync.
  tiptap.value.commands.setContent(initialDoc);

  initializeDecorationView(cloneDeep(initialAnnotations.value));

  resetHistory(tiptap.value);
}

/**
 * Resets the undo history of the editor.
 *
 * Done by unregistering and registering the history plugin. The easiest option, since recreating
 * the editor state is too expensive and accessing the history state directly is neither type-safe nor reliable.
 *
 * @param {TiptapEditor} editor - The editor.
 * @returns {void} This function does not return any value.
 */
function resetHistory(editor: TiptapEditor): void {
  editor.unregisterPlugin("history");
  editor.registerPlugin(history());
}

/**
 * Makes the editor's current document the last saved one and resets the undo history, so undo can't bring back the
 * statuses from before the save.
 *
 * @returns {void} This function does not return any value.
 */
function setNewInitialDocState() {
  if (!tiptap.value) {
    return;
  }

  initialDoc = tiptap.value.getJSON();
  initialPlainText = tiptap.value.state.doc.textContent;

  resetHistory(tiptap.value);
}

function destroyTiptap(): void {
  tiptap.value?.destroy();
  tiptap.value = null;
}

/**
 * Stores the given annotations as the last saved state. Cloned, since the editor handles the annotation
 * objects themselves.
 *
 * @param {{ structuralAnnotations?: Map<string, Annotation>; annotations?: Map<string, Annotation> }} data - The
 *   inline and structural annotations as parsed from the saved document.
 * @returns {void} This function does not return any value.
 */
function setAnnotations(data: { structuralAnnotations?: Map<string, Annotation>; annotations?: Map<string, Annotation> }): void {
  initialAnnotations.value = cloneDeep(data.annotations);
  initialStructuralAnnotations.value = cloneDeep(data.structuralAnnotations);
}

/**
 * Sets the ToC keys of the blocks the selection touches. Assigns only if they changed, so moving within a block
 * doesn't re-render the ToC.
 *
 * @param {TiptapEditor} editor - The editor
 * @returns {void} This function does not return any value.
 */
function updateActiveBlockKeys(editor: TiptapEditor): void {
  const { $from, $to } = editor.state.selection;
  const keys: Set<string> = getBlockKeysBetween($from, $to);
  const current: ReadonlySet<string> = activeBlockKeys.value;

  if (keys.size !== current.size || [...keys].some((key) => !current.has(key))) {
    activeBlockKeys.value = keys;
  }
}

/**
 * Recomputes the structural nodes that lack required values. Runs on every document change, alongside the ToC.
 *
 * @param {Node} doc - The editor's current document
 * @returns {void} This function does not return any value.
 */
function updateIncompleteStructuralNodes(doc: Node): void {
  incompleteStructuralNodes.value = findIncompleteStructuralNodes(doc);
}

/**
 * Rebuilds the table of contents on every document change. Unchanged nodes reuse their cached items, so their rows
 * don't re-render.
 *
 * @param {Node} doc - The editor's current document
 * @returns {void} This function does not return any value.
 */
function updateTableOfContent(doc: Node): void {
  tableOfContent.value = buildDocStructure(doc, tocItemCache);
}

export function useTiptapStore() {
  return {
    activeBlockKeys,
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
    setAnnotations,
    setNewInitialState: setNewInitialDocState,
  };
}
