import { Editor, getSchema, type Extensions } from "@tiptap/core";
import { Node as DocNode, Slice } from "@tiptap/pm/model";
import { EditorView } from "@tiptap/pm/view";
import { history } from "prosemirror-history";
import type {
  ContentEditor,
  ContentEditorCommands,
  ContentEditorEvent,
  ContentEditorEventHandler,
  ContentEditorFactory,
  ContentEditorOptions,
  ContentEditorState,
} from "../../core";
import { DEFAULT_DISPLAY_SETTINGS } from "./config/editor";
import { createExtensions, type ExtensionOptions } from "./extensions";
import { cloneDeep, type Annotation } from "./external";
import type {
  ApiJson,
  BlockClassificationRange,
  EditorSettings,
  IncompleteStructuralNode,
  StandoffParseIssue,
  ToCItem,
} from "./models/types";
import StandoffConverter from "./services/standoffConverter";
import { collectInlineAnnotations } from "./utils/helper/annotationHelper";
import { pastedSliceToRawText } from "./utils/helper/clipboardHelper";
import { getVisibleDocRange } from "./utils/helper/positionHelper";
import { findIncompleteStructuralNodes } from "./utils/helper/structuralCompleteness";
import { buildDocStructure, getBlockClassificationRanges, getBlockKeysBetween } from "./utils/helper/structureHelper";

/** What the text editor changes */
export interface TextEditorCommands extends ContentEditorCommands {
  /** Shows or hides the block decorations and the formatting marks. */
  setDisplaySettings(settings: EditorSettings): boolean;
  /** Makes the current document the last saved one and resets the undo history. */
  setSavedState(): boolean;
}

/** The text editor's content: a standoff document as fetched from the API */
export type TextEditorContent = ApiJson;

/** What the text editor asks the host for */
export type TextEditorRequest =
  /** The `¬` formatting mark of a line break was clicked, e.g. to edit its attributes */
  | { type: "editLineBreak"; uuid: string }
  /** An annotation shortcut was pressed, to annotate the selection with the shape */
  | { type: "annotate"; shapeRef: string };

/** The settings of a text editor instance */
export interface TextEditorSettings extends Pick<ExtensionOptions, "getAppearance" | "annotationShortcuts"> {
  /** Shapes whose annotations are shown */
  filter: string[];
  /** Block decorations and formatting marks, {@linkcode DEFAULT_DISPLAY_SETTINGS} if not given */
  displaySettings?: EditorSettings;
}

/** What the text editor tells. Arrays and sets are replaced on change, never mutated. */
export interface TextEditorState extends ContentEditorState {
  readonly parseIssues: readonly StandoffParseIssue[];
  /** The ToC keys of the blocks the selection touches */
  getActiveBlockKeys(): ReadonlySet<string>;
  getBlockClassificationRanges(): BlockClassificationRange[];
  /** The structural nodes that lack required or valid values */
  getIncompleteStructuralNodes(): IncompleteStructuralNode[];
  /** The range annotations as last loaded or saved, by uuid */
  getSavedAnnotations(): Map<string, Annotation>;
  /** The structural annotations as last loaded or saved, by uuid */
  getSavedStructuralAnnotations(): Map<string, Annotation>;
  getToC(): ToCItem[];
}

/** A text editor instance, created by {@linkcode createTextEditor} */
export interface TextEditor extends ContentEditor {
  readonly commands: TextEditorCommands;
  readonly state: TextEditorState;
  /**
   * Moves the editor into the given element.
   *
   * @param {HTMLElement} element - The element that hosts the editor from now on.
   */
  mount(element: HTMLElement): void;
  /** Temporary: for host code that still calls Tiptap directly, until it uses `commands` and `state` instead. */
  readonly tiptap: Editor;
}

/**
 * Creates a text editor from a standoff document. The editor owns its Tiptap instance, the last saved state and the
 * data derived from the document (ToC, block ranges, ...).
 *
 * @param {ContentEditorOptions<TextEditorContent, TextEditorSettings, TextEditorRequest>} options - The content, the
 *   settings of this instance and the handler of its requests.
 * @returns {TextEditor} The editor, mounted on a detached element until {@linkcode TextEditor.mount}.
 */
export function createTextEditor(
  options: ContentEditorOptions<TextEditorContent, TextEditorSettings, TextEditorRequest>,
): TextEditor {
  const { content, settings, onRequest } = options;

  const handlers = new Map<ContentEditorEvent, Set<ContentEditorEventHandler>>();

  let filter: string[] = settings.filter;
  let displaySettings: EditorSettings = settings.displaySettings ?? structuredClone(DEFAULT_DISPLAY_SETTINGS);

  let initialDoc: ReturnType<Editor["getJSON"]> | null = null;
  let initialPlainText: string | null = null;

  let activeBlockKeys: ReadonlySet<string> = new Set();
  let blockClassificationRanges: BlockClassificationRange[] = [];
  let incompleteStructuralNodes: IncompleteStructuralNode[] = [];
  let tableOfContent: ToCItem[] = [];
  // Unchanged nodes reuse their items, so their ToC rows don't re-render
  const tocItemCache = new WeakMap<DocNode, ToCItem>();

  let resizeObserver: ResizeObserver | null = null;
  let scrollContainer: HTMLElement | null = null;

  const extensions: Extensions = createExtensions({
    getAppearance: settings.getAppearance,
    annotationShortcuts: settings.annotationShortcuts,
    onHardBreakMarkerClick: (uuid: string) => onRequest?.({ type: "editLineBreak", uuid }),
    onAnnotationShortcut: (shapeRef: string) => onRequest?.({ type: "annotate", shapeRef }),
  });

  const { tipTapJson, annotations, structuralAnnotations, issues } = new StandoffConverter(
    content,
    getSchema(extensions),
  ).getData();

  // Cloned, since the editor takes over the annotation objects themselves
  const savedAnnotations: Map<string, Annotation> = cloneDeep(annotations);
  const savedStructuralAnnotations: Map<string, Annotation> = cloneDeep(structuralAnnotations);

  const tiptap = new Editor({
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
    onCreate: () => {
      // Needs the full document to calculate the visible range
      initializeDecorationView(annotations);
      tiptap.commands.setBlockDecorationSettings(displaySettings);

      // Taken from the editor, since it has more context than the raw JSON of the converter
      initialDoc = tiptap.getJSON();
      initialPlainText = tiptap.state.doc.textContent;

      addViewListeners();
      updateDocumentData();
      emit("create");
    },
    onUpdate: () => {
      updateDocumentData();
      emit("update");
    },
    onSelectionUpdate: () => {
      updateActiveBlockKeys();
      emit("selectionUpdate");
    },
    onTransaction: () => emit("transaction"),
    onDestroy: () => {
      removeViewListeners();
      emit("destroy");
    },
  });

  function addViewListeners(): void {
    scrollContainer = tiptap.view.dom.parentElement;
    scrollContainer?.addEventListener("scroll", updateViewportDecorations);

    resizeObserver = new ResizeObserver(() => {
      blockClassificationRanges = getBlockClassificationRanges(tiptap.state.doc);
      updateViewportDecorations();
      emit("resize");
    });
    resizeObserver.observe(tiptap.view.dom);

    if (scrollContainer) {
      resizeObserver.observe(scrollContainer);
    }
  }

  function emit(event: ContentEditorEvent): void {
    handlers.get(event)?.forEach((handler) => handler());
  }

  function initializeDecorationView(decorated: Map<string, Annotation>): void {
    const { from, to } = getVisibleDocRange(tiptap.view);

    tiptap.commands.initializeDecorations(decorated, filter, from, to);
  }

  /**
   * Compares, in order: the plain text (fast path), the whole document, the number of annotations and their statuses.
   *
   * @returns {boolean} Whether the document or its annotations differ from the last loaded or saved state.
   */
  function isDirty(): boolean {
    // TODO: Check if any modal/annotation form is openend or in edit mode. Do later

    if (tiptap.state.doc.textContent !== initialPlainText) {
      console.log("Text has changed.");
      return true;
    }

    // Maybe a bit slow on longer texts, but most cases are caught by the plain text comparison
    if (JSON.stringify(tiptap.getJSON()) !== JSON.stringify(initialDoc)) {
      console.log("Doc has changed.");
      return true;
    }

    const current: Map<string, Annotation> = collectInlineAnnotations(tiptap.state);

    if (savedAnnotations.size !== current.size) {
      console.log("Annotation size has changed.");
      return true;
    }

    // A modified status means something changed, no need to compare deeply
    if (
      current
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

  function mount(element: HTMLElement): void {
    const parent: ParentNode | null = tiptap.view.dom.parentNode;

    if (!parent || parent === element) {
      return;
    }

    // As Tiptap's own framework bindings do: move the view into the element instead of recreating it
    element.append(...parent.childNodes);
    tiptap.view.updateRoot();
    tiptap.setOptions({ element });

    // Mounted after creation: the listeners still observe the detached element
    if (resizeObserver) {
      removeViewListeners();
      addViewListeners();
    }
  }

  function off(event: ContentEditorEvent, handler: ContentEditorEventHandler): void {
    handlers.get(event)?.delete(handler);
  }

  function on(event: ContentEditorEvent, handler: ContentEditorEventHandler): () => void {
    if (!handlers.has(event)) {
      handlers.set(event, new Set());
    }

    handlers.get(event)?.add(handler);

    return () => off(event, handler);
  }

  function removeViewListeners(): void {
    scrollContainer?.removeEventListener("scroll", updateViewportDecorations);
    scrollContainer = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
  }

  function reset(): boolean {
    // Not the plain text: it is "" for an empty text, which must be resettable too
    if (!initialDoc) {
      return false;
    }

    // Goes through Tiptap's dispatchTransaction, keeping its internal state in sync
    tiptap.commands.setContent(initialDoc);
    initializeDecorationView(cloneDeep(savedAnnotations));
    resetHistory();

    return true;
  }

  /**
   * Resets the undo history by unregistering and registering the history plugin. Recreating the editor state is too
   * expensive, and accessing the history state directly is neither type-safe nor reliable.
   */
  function resetHistory(): void {
    tiptap.unregisterPlugin("history");
    tiptap.registerPlugin(history());
  }

  function setDisplaySettings(newSettings: EditorSettings): boolean {
    displaySettings = newSettings;
    tiptap.commands.setBlockDecorationSettings(newSettings);

    if (newSettings.documentStructures) {
      tiptap.commands.showInvisibleCharacters();
    } else {
      tiptap.commands.hideInvisibleCharacters();
    }

    return true;
  }

  function setFilter(shapeRefs: string[]): boolean {
    filter = shapeRefs;

    return tiptap.commands.applyFilterUpdates(shapeRefs);
  }

  function setSavedState(): boolean {
    initialDoc = tiptap.getJSON();
    initialPlainText = tiptap.state.doc.textContent;
    resetHistory();

    return true;
  }

  /** Assigns new keys only if they changed, so moving within a block doesn't re-render the ToC. */
  function updateActiveBlockKeys(): void {
    const { $from, $to } = tiptap.state.selection;
    const keys: Set<string> = getBlockKeysBetween($from, $to);

    if (keys.size !== activeBlockKeys.size || [...keys].some((key) => !activeBlockKeys.has(key))) {
      activeBlockKeys = keys;
    }
  }

  /** Recomputes everything derived from the document. Splits and merges change the blocks around an unmoved cursor. */
  function updateDocumentData(): void {
    const doc: DocNode = tiptap.state.doc;

    tableOfContent = buildDocStructure(doc, tocItemCache);
    updateActiveBlockKeys();
    incompleteStructuralNodes = findIncompleteStructuralNodes(doc);
    blockClassificationRanges = getBlockClassificationRanges(doc);
  }

  function updateViewportDecorations(): void {
    const { from, to } = getVisibleDocRange(tiptap.view);

    tiptap.commands.applyViewportUpdates({ from, to });
  }

  return {
    commands: {
      reset,
      setDisplaySettings,
      setFilter,
      setSavedState,
    },
    state: {
      parseIssues: issues,
      getActiveBlockKeys: () => activeBlockKeys,
      getBlockClassificationRanges: () => blockClassificationRanges,
      getIncompleteStructuralNodes: () => incompleteStructuralNodes,
      getSavedAnnotations: () => savedAnnotations,
      getSavedStructuralAnnotations: () => savedStructuralAnnotations,
      getToC: () => tableOfContent,
      isDirty,
    },
    get isDestroyed() {
      return tiptap.isDestroyed;
    },
    get isEditable() {
      return tiptap.isEditable;
    },
    tiptap,
    destroy: () => tiptap.destroy(),
    mount,
    off,
    on,
    setEditable: (editable: boolean) => tiptap.setEditable(editable, false),
  };
}

createTextEditor satisfies ContentEditorFactory<TextEditorContent, TextEditorSettings, TextEditorRequest, TextEditor>;
