import { type ChainedCommands, Editor, getSchema, type Extensions } from "@tiptap/core";
import { Node as DocNode, Schema, Slice } from "@tiptap/pm/model";
import { DecorationSet, EditorView } from "@tiptap/pm/view";
import { history } from "prosemirror-history";
import type {
  ContentChanges,
  ContentEditor,
  ContentEditorCommands,
  ContentEditorEvent,
  ContentEditorEventHandler,
  ContentEditorFactory,
  ContentEditorOptions,
  ContentEditorState,
  ContentSaveResult,
  SaveProblem,
} from "../../core";
import { isNativeType, PARSE_ISSUE_CODE } from "./config/constants";
import { DEFAULT_DISPLAY_SETTINGS, HEADING_LEVELS, type HeadingLevel } from "./config/editor";
import { createExtensions, type ExtensionOptions } from "./extensions";
import { ANNOTATION_DECORATION_KEY } from "./extensions/annotationDecoration";
import {
  cloneDeep,
  type Annotation,
  type ElementNodeStatus,
  type ModelAnnotationShape,
  type ModelContext,
  type NativeType,
} from "./external";
import { createConfigLookups, type TextConfigLookups } from "./config/lookups";
import type {
  ApiJson,
  BlockClassificationRange,
  DocAnnotation,
  EditorSettings,
  IncompleteStructuralNode,
  Range,
  StandoffParseIssue,
  TiptapJson,
  ToCItem,
} from "./models/types";
import StandoffConverter from "./services/standoffConverter";
import { createAnnotationChangeCollector } from "./utils/helper/annotationChangesHelper";
import {
  collectBlockClassifications,
  collectInlineAnnotations,
  normalizeAnnotation,
  stampUuid,
  toAnnotation,
} from "./utils/helper/annotationHelper";
import { pastedSliceToRawText } from "./utils/helper/clipboardHelper";
import {
  findDecorationBoundariesByUuid,
  findNodeBoundariesByUuid,
  findNodePosByUuid,
  getVisibleDocRange,
} from "./utils/helper/positionHelper";
import { validateSelection } from "./utils/helper/selectionHelper";
import { findIncompleteStructuralNodes } from "./utils/helper/structuralCompleteness";
import { buildDocStructure, getBlockClassificationRanges, getBlockKeysBetween } from "./utils/helper/structureHelper";

/** The text editor's changes. `annotations` holds the structure elements first, then the inline annotations. */
export interface TextEditorChanges extends ContentChanges<Annotation> {
  /** The inline annotations among `annotations`: ranges and zero-points */
  inline: Annotation[];
  /** The structure elements among `annotations`: blocks, line breaks and block classifications */
  structural: Annotation[];
}

/** The type of a text block: a paragraph or a heading of a level */
export type TextBlockType = "paragraph" | HeadingLevel;

/** The shape of a new table */
export interface TableOptions {
  rows: number;
  columns: number;
  /** Whether the first row holds label cells */
  withLabelRow: boolean;
}

/**
 * What the text editor changes. Commands that act on the selection focus the editor first, e.g. after a toolbar click.
 */
export interface TextEditorCommands extends ContentEditorCommands<Annotation> {
  /** Adds the annotation at the range: as block classification, zero-point or range annotation, by its shape. */
  addAnnotation(annotation: Annotation, range: Range): boolean;
  applySaved(changes: TextEditorChanges, result: ContentSaveResult): boolean;
  insertLineBreak(): boolean;
  insertSpecialCharacter(character: string): boolean;
  redo(): boolean;
  /** Focuses the editor and selects the range, e.g. one from `state.getSelection()`. */
  select(range: Range): boolean;
  /** Turns the blocks of the selection into paragraphs or headings. */
  setBlockType(type: TextBlockType): boolean;
  /** Shows or hides the block decorations and the formatting marks. */
  setDisplaySettings(settings: EditorSettings): boolean;
  toggleList(): boolean;
  undo(): boolean;
  /** Replaces the annotation of the structural node (paragraph, heading, line break, ...) with the uuid. */
  updateStructuralAnnotation(uuid: string, annotation: Annotation): boolean;
  /** Table commands, for the table at the selection */
  table: {
    addColumnAfter(): boolean;
    addColumnBefore(): boolean;
    addRowAfter(): boolean;
    addRowBefore(): boolean;
    delete(): boolean;
    deleteColumn(): boolean;
    deleteRow(): boolean;
    insert(options: TableOptions): boolean;
    mergeCells(): boolean;
    mergeOrSplit(): boolean;
    splitCell(): boolean;
    /** Makes the selected cells label cells, or normal cells if they are label cells already. */
    toggleLabelCells(): boolean;
    toggleLabelColumn(): boolean;
    toggleLabelRow(): boolean;
  };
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
export interface TextEditorState extends ContentEditorState<Annotation> {
  readonly parseIssues: readonly StandoffParseIssue[];
  getChanges(): TextEditorChanges;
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
  /** The text an annotation covers, empty for zero-point annotations */
  getAnnotatedText(uuid: string): string;
  /** The type of the block at the selection, `null` outside paragraphs and headings */
  getBlockType(): TextBlockType | null;
  getSelection(): Range;
  /** The inline annotations (ranges and zero-points) the selection touches */
  getSelectionAnnotations(): Annotation[];
  /** The block classification with the uuid, `null` if no block carries it */
  getBlockClassification(uuid: string): Annotation | null;
  /** The document as JSON, e.g. for debugging */
  getDocumentJson(): TiptapJson;
  /**
   * The top of the range's start and the bottom of its end, in viewport coordinates, e.g. to draw beside the text.
   *
   * @throws {RangeError} If a position is outside the document.
   */
  getRangeBounds(range: Range): { top: number; bottom: number };
  getText(): string;
  /**
   * The annotation of the structural node with the uuid, stamped with that uuid, and the node's native type.
   * `null` if no node has the uuid or the node has no structural annotation shape.
   */
  getStructuralAnnotation(uuid: string): StructuralAnnotation | null;
  isInList(): boolean;
  isInTable(): boolean;
  /**
   * Checks that the selection can carry an annotation of the shape.
   *
   * @throws {AnnotationRangeError} If it can't, with a message for the user.
   */
  validateSelection(shape: ModelAnnotationShape): void;
}

/** The annotation of a structural node, see {@linkcode TextEditorState.getStructuralAnnotation} */
export interface StructuralAnnotation {
  annotation: Annotation;
  native: NativeType;
}

/** A text editor instance, created by {@linkcode createTextEditor} */
export interface TextEditor extends ContentEditor<Annotation> {
  readonly commands: TextEditorCommands;
  readonly state: TextEditorState;
}

// Built on first use by `getTextEditorSchema`
let schema: Schema | null = null;

/**
 * Creates a text editor from a standoff document. The editor owns its Tiptap instance, the last saved state and the
 * data derived from the document (ToC, block ranges, ...).
 *
 * @param {ContentEditorOptions<TextEditorContent, ModelContext, TextEditorSettings, TextEditorRequest>} options - The
 *   content, the model and its config, the settings of this instance and the handler of its requests.
 * @returns {TextEditor} The editor, outside the document until {@linkcode TextEditor.mount}.
 */
export function createTextEditor(
  options: ContentEditorOptions<TextEditorContent, ModelContext, TextEditorSettings, TextEditorRequest>,
): TextEditor {
  const { content, context, settings, onRequest } = options;
  const lookups: TextConfigLookups = createConfigLookups(context);
  const { getAnnotationRepresentation, getAnnotationShape, getShapeOfNative, isZeroPoint } = lookups;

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

  // The editor's own element and scroll container, the positioning context for overlays
  const element: HTMLElement = document.createElement("div");

  element.className = "text-editor";
  element.spellcheck = false;

  const extensions: Extensions = createExtensions({
    getAppearance: settings.getAppearance,
    annotationShortcuts: settings.annotationShortcuts,
    onHardBreakMarkerClick: (uuid: string) => onRequest?.({ type: "editLineBreak", uuid }),
    onAnnotationShortcut: (shapeRef: string) => onRequest?.({ type: "annotate", shapeRef }),
  });

  const { tipTapJson, annotations, structuralAnnotations, issues } = new StandoffConverter(
    content,
    getSchema(extensions),
    lookups,
  ).getData();

  // Cloned, since the editor takes over the annotation objects themselves
  const savedAnnotations: Map<string, Annotation> = cloneDeep(annotations);
  const savedStructuralAnnotations: Map<string, Annotation> = cloneDeep(structuralAnnotations);
  const saveBlockedReason: string | undefined = getSaveBlockedReason(issues);

  const tiptap = new Editor({
    element,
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

  function addAnnotation(annotation: Annotation, { from, to }: Range): boolean {
    if (isBlockClassification(annotation)) {
      return tiptap.commands.addBlockClassification(annotation, from, to);
    } else if (isZeroPoint(annotation.node)) {
      // TODO: Cursor is set before the inserted element, not after. Fix later
      return tiptap.commands.addZeroPointAnnotation(annotation, from);
    }

    return tiptap.commands.addAnnotationDecoration(annotation, from, to);
  }

  function addViewListeners(): void {
    element.addEventListener("scroll", updateViewportDecorations);

    resizeObserver = new ResizeObserver(() => {
      blockClassificationRanges = getBlockClassificationRanges(tiptap.state.doc);
      updateViewportDecorations();
      emit("resize");
    });
    resizeObserver.observe(tiptap.view.dom);
    resizeObserver.observe(element);
  }

  /**
   * Takes over the saved annotations as the last saved state, then the current document, and resets the undo history,
   * so undo can't bring back the statuses from before the save.
   */
  function applySaved(changes: TextEditorChanges, { deletedOrphans }: ContentSaveResult): boolean {
    const saved: Map<string, Annotation> = takeOverSaved(changes.inline, savedAnnotations, deletedOrphans);
    const savedStructural: Map<string, Annotation> = takeOverSaved(
      changes.structural,
      savedStructuralAnnotations,
      deletedOrphans,
    );

    // Before the saved document is taken over, since the annotations are part of it. Range annotations live in their
    // decorations, zero-points and structural annotations in the document.
    tiptap.commands.applySavedAnnotations(saved);
    tiptap.commands.applySavedDocAnnotations(savedStructural, deletedOrphans);

    initialDoc = tiptap.getJSON();
    initialPlainText = tiptap.state.doc.textContent;
    resetHistory();

    return true;
  }

  function destroy(): void {
    tiptap.destroy();
    element.remove();
  }

  function emit(event: ContentEditorEvent): void {
    handlers.get(event)?.forEach((handler) => handler());
  }

  /**
   * Finds an annotation: a block classification by its blocks, a range annotation by its decorations, a zero-point by
   * its node.
   *
   * @returns The covered range and how the annotation is rendered, `null` if it isn't in the document.
   */
  function findAnnotation(uuid: string): { range: Range; renderType: "blockClassification" | "range" | "zeroPoint" } | null {
    const block: BlockClassificationRange | undefined = blockClassificationRanges.find((range) => range.uuid === uuid);

    if (block) {
      return { range: { from: block.startPos, to: block.endPos }, renderType: "blockClassification" };
    }

    const decorations: DecorationSet | undefined = ANNOTATION_DECORATION_KEY.getState(tiptap.state)?.all;
    const decorated: Range | null = decorations ? findDecorationBoundariesByUuid(decorations, uuid) : null;

    if (decorated) {
      return { range: decorated, renderType: "range" };
    }

    const node: Range | null = findNodeBoundariesByUuid(tiptap.state.doc, uuid);

    return node ? { range: node, renderType: "zeroPoint" } : null;
  }

  function focusAnnotation(uuid: string): boolean {
    const found = findAnnotation(uuid);

    if (!found) {
      console.error(`Annotation with uuid ${uuid} not found`);
      return false;
    }

    return run((chain) =>
      chain.toggleAnnotationHighlight("off", uuid, { renderType: found.renderType }).setTextSelection(found.range.to),
    );
  }

  function focusNode(uuid: string): boolean {
    const pos: number | null = findNodePosByUuid(tiptap.state.doc, uuid);

    if (pos === null) {
      return false;
    }

    // Without Tiptap's own scroll, which jumps instantly and would cut the smooth scroll short
    tiptap.chain().focus(null, { scrollIntoView: false }).setTextSelection(pos).run();

    const element: Node | null = tiptap.view.nodeDOM(pos);

    if (element instanceof Element) {
      element.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } else {
      tiptap.commands.scrollIntoView();
    }

    return true;
  }

  function getAnnotatedText(uuid: string): string {
    const found = findAnnotation(uuid);

    return found?.renderType === "range" ? tiptap.state.doc.textBetween(found.range.from, found.range.to) : "";
  }

  function getBlockClassification(uuid: string): Annotation | null {
    const docAnnotation: DocAnnotation | undefined = collectBlockClassifications(tiptap.state.doc).get(uuid);

    if (!docAnnotation) {
      return null;
    }

    return toAnnotation(docAnnotation, savedStructuralAnnotations.has(uuid) ? "unchanged" : "created");
  }

  function getBlockType(): TextBlockType | null {
    const level: HeadingLevel | undefined = HEADING_LEVELS.find((candidate) => tiptap.isActive("heading", { level: candidate }));

    if (level) {
      return level;
    } else if (tiptap.isActive("paragraph")) {
      return "paragraph";
    }

    return null;
  }

  function getChanges(): TextEditorChanges {
    const { annotations: inline, structureElements: structural } = createAnnotationChangeCollector(
      tiptap.state,
      { annotations: savedAnnotations, structuralAnnotations: savedStructuralAnnotations },
      lookups,
    ).collectAnnotationChanges();

    return { body: tiptap.state.doc.textContent, annotations: [...structural, ...inline], inline, structural };
  }

  /** The type of a node's annotation, e.g. `p`, or the node's own type if no shape is mapped to it. */
  function getNodeLabel(node: DocNode): string {
    const name: string = node.type.name;

    return (isNativeType(name) ? getShapeOfNative(name)?.type : undefined) ?? name;
  }

  /** Blocks without text first, since the server rejects them, then structure elements with missing values. */
  function getRangeBounds({ from, to }: Range): { top: number; bottom: number } {
    return { top: tiptap.view.coordsAtPos(from).top, bottom: tiptap.view.coordsAtPos(Math.max(from, to)).bottom };
  }

  function getSaveProblems(): SaveProblem[] {
    const problems: SaveProblem[] = [];
    const emptyBlocks: DocNode[] = findEmptyBlocks(tiptap.state.doc);

    if (emptyBlocks.length > 0) {
      const types: string = emptyBlocks.map((node) => getNodeLabel(node)).join(", ");

      problems.push({
        code: "emptyBlocks",
        summary: "Empty structure elements",
        message: "Some structure elements contain no text. Please delete them or add text: " + types,
        details: [types],
      });
    }

    if (incompleteStructuralNodes.length > 0) {
      const types: string = [...new Set(incompleteStructuralNodes.map(({ type }) => type))].join(", ");

      problems.push({
        code: "incompleteStructure",
        summary: "Missing values",
        message: `${incompleteStructuralNodes.length} structure element(s) (${types}) lack required or valid values. Please fill them in before saving.`,
        details: incompleteStructuralNodes.map(({ type, uuid, problems }) => `${type} ${uuid}: ${problems.join(", ")}`),
        target: incompleteStructuralNodes[0].uuid,
      });
    }

    return problems;
  }

  function getStructuralAnnotation(uuid: string): StructuralAnnotation | null {
    const pos: number | null = findNodePosByUuid(tiptap.state.doc, uuid);
    const node: DocNode | null | undefined = pos === null ? null : tiptap.state.doc.nodeAt(pos);

    if (!node) {
      console.warn(`No node with the uuid "${uuid}" exists, so its annotation can't be read.`);
      return null;
    }

    const native: string = node.type.name;

    if (!isNativeType(native) || !getShapeOfNative(native)) {
      console.error(`"${native}" has no structural annotation shape.`);
      return null;
    }

    const status: ElementNodeStatus = savedStructuralAnnotations.has(uuid) ? "unchanged" : "created";
    const annotation: Annotation = toAnnotation(node.attrs._annotation, status);

    // The one in `_annotation` is stale for split or new blocks
    stampUuid(annotation, uuid);

    return { annotation, native };
  }

  function highlightAnnotation(uuid: string, on: boolean): boolean {
    const found = findAnnotation(uuid);

    return found !== null && tiptap.commands.toggleAnnotationHighlight(on ? "on" : "off", uuid, { renderType: found.renderType });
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
  function isBlockClassification(annotation: Annotation): boolean {
    const shape: ModelAnnotationShape | undefined = getAnnotationShape(annotation.node);

    return !!shape && getAnnotationRepresentation(shape) === "blockClassification";
  }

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

  function mount(host: HTMLElement): void {
    if (element.parentElement === host) {
      return;
    }

    host.append(element);
    // ProseMirror resolves its root (document or shadow root) once it is attached
    tiptap.view.updateRoot();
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

  function removeAnnotation(annotation: Annotation): boolean {
    if (isBlockClassification(annotation)) {
      return tiptap.commands.removeBlockClassification(annotation.node.properties.uuid);
    } else if (isZeroPoint(annotation.node)) {
      return tiptap.commands.removeZeroPointAnnotation(annotation);
    }

    return tiptap.commands.removeAnnotationDecoration(annotation);
  }

  function removeViewListeners(): void {
    element.removeEventListener("scroll", updateViewportDecorations);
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

  /**
   * Runs a Tiptap command chain on the focused editor.
   *
   * @returns {boolean} Whether the chain ran.
   */
  function run(build: (chain: ChainedCommands) => ChainedCommands): boolean {
    return build(tiptap.chain().focus()).run();
  }

  function setBlockType(type: TextBlockType): boolean {
    if (type === "paragraph") {
      return run((chain) => chain.setNode("paragraph"));
    }

    return run((chain) => chain.setNode("heading", { level: type }));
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

  /**
   * Updates the saved annotations of one kind in place.
   *
   * @returns {Map<string, Annotation>} The saved (not deleted) annotations by uuid, to be written back into the editor.
   */
  function takeOverSaved(
    changed: Annotation[],
    saved: Map<string, Annotation>,
    deletedOrphans: string[],
  ): Map<string, Annotation> {
    const written = new Map<string, Annotation>();

    changed.forEach((annotation: Annotation) => {
      const uuid: string = annotation.node.properties.uuid;

      if (annotation.status === "deleted") {
        saved.delete(uuid);
      } else {
        // Two separate clones, since the editor takes over the annotation object itself
        saved.set(uuid, normalizeAnnotation(annotation, deletedOrphans));
        written.set(uuid, normalizeAnnotation(annotation, deletedOrphans));
      }
    });

    return written;
  }

  function toggleLabelCells(): boolean {
    const isLabel: boolean = tiptap.isActive("tableCell", { role: "label" });

    return run((chain) => chain.setCellAttribute("role", isLabel ? null : "label"));
  }

  /** Assigns new keys only if they changed, so moving within a block doesn't re-render the ToC. */
  function updateActiveBlockKeys(): void {
    const { $from, $to } = tiptap.state.selection;
    const keys: Set<string> = getBlockKeysBetween($from, $to);

    if (keys.size !== activeBlockKeys.size || [...keys].some((key) => !activeBlockKeys.has(key))) {
      activeBlockKeys = keys;
    }
  }

  function updateAnnotation(annotation: Annotation): boolean {
    if (isBlockClassification(annotation)) {
      return tiptap.commands.updateBlockClassification(annotation);
    } else if (isZeroPoint(annotation.node)) {
      return tiptap.commands.updateZeroPointAnnotation(annotation);
    }

    return tiptap.commands.updateAnnotationDecoration(annotation);
  }

  /** Recomputes everything derived from the document. Splits and merges change the blocks around an unmoved cursor. */
  function updateDocumentData(): void {
    const doc: DocNode = tiptap.state.doc;

    tableOfContent = buildDocStructure(doc, tocItemCache, lookups);
    updateActiveBlockKeys();
    incompleteStructuralNodes = findIncompleteStructuralNodes(doc, lookups);
    blockClassificationRanges = getBlockClassificationRanges(doc);
  }

  function updateViewportDecorations(): void {
    const { from, to } = getVisibleDocRange(tiptap.view);

    tiptap.commands.applyViewportUpdates({ from, to });
  }

  return {
    commands: {
      addAnnotation,
      applySaved,
      focusAnnotation,
      focusNode,
      highlightAnnotation,
      insertLineBreak: () => run((chain) => chain.setHardBreak()),
      insertSpecialCharacter: (character: string) => run((chain) => chain.insertSpecialCharacter(character)),
      redo: () => tiptap.commands.redo(),
      removeAnnotation,
      reset,
      select: (range: Range) => run((chain) => chain.setTextSelection(range)),
      setBlockType,
      setDisplaySettings,
      setFilter,
      toggleList: () => run((chain) => chain.toggleBulletList()),
      undo: () => tiptap.commands.undo(),
      updateAnnotation,
      updateStructuralAnnotation: (uuid: string, annotation: Annotation) =>
        tiptap.commands.updateStructuralAnnotation(uuid, annotation),
      table: {
        addColumnAfter: () => run((chain) => chain.addColumnAfter()),
        addColumnBefore: () => run((chain) => chain.addColumnBefore()),
        addRowAfter: () => run((chain) => chain.addRowAfter()),
        addRowBefore: () => run((chain) => chain.addRowBefore()),
        delete: () => run((chain) => chain.deleteTable()),
        deleteColumn: () => run((chain) => chain.deleteColumn()),
        deleteRow: () => run((chain) => chain.deleteRow()),
        insert: ({ rows, columns, withLabelRow }: TableOptions) =>
          run((chain) => {
            const inserted: ChainedCommands = chain.insertTable({ rows, cols: columns, withHeaderRow: false });

            return withLabelRow ? inserted.toggleLabelRow() : inserted;
          }),
        mergeCells: () => run((chain) => chain.mergeCells()),
        mergeOrSplit: () => run((chain) => chain.mergeOrSplit()),
        splitCell: () => run((chain) => chain.splitCell()),
        toggleLabelCells,
        toggleLabelColumn: () => run((chain) => chain.toggleLabelColumn()),
        toggleLabelRow: () => run((chain) => chain.toggleLabelRow()),
      },
    },
    state: {
      parseIssues: issues,
      saveBlockedReason,
      getChanges,
      getSaveProblems,
      getActiveBlockKeys: () => activeBlockKeys,
      getAnnotatedText,
      getBlockClassification,
      getBlockType,
      getBlockClassificationRanges: () => blockClassificationRanges,
      getDocumentJson: () => tiptap.getJSON() as TiptapJson,
      getIncompleteStructuralNodes: () => incompleteStructuralNodes,
      getRangeBounds,
      getSavedAnnotations: () => savedAnnotations,
      getSavedStructuralAnnotations: () => savedStructuralAnnotations,
      getSelection: () => ({ from: tiptap.state.selection.from, to: tiptap.state.selection.to }),
      getSelectionAnnotations: () => {
        const { from, to } = tiptap.state.selection;

        return [...collectInlineAnnotations(tiptap.state, { from, to }).values()];
      },
      getStructuralAnnotation,
      getText: () => tiptap.state.doc.textContent,
      getToC: () => tableOfContent,
      isDirty,
      isInList: () => tiptap.isActive("bulletList"),
      isInTable: () => tiptap.isActive("table"),
      validateSelection: (shape: ModelAnnotationShape) => void validateSelection(tiptap.state.selection, shape, lookups),
    },
    get isDestroyed() {
      return tiptap.isDestroyed;
    },
    get isEditable() {
      return tiptap.isEditable;
    },
    element,
    destroy,
    mount,
    off,
    on,
    setEditable: (editable: boolean) => tiptap.setEditable(editable, false),
  };
}

/**
 * Finds the blocks without text. An empty document is saved without blocks, ProseMirror's placeholder paragraph isn't
 * one.
 *
 * @param {DocNode} doc - The document.
 * @returns {DocNode[]} The empty blocks, outermost only.
 */
function findEmptyBlocks(doc: DocNode): DocNode[] {
  const empty: DocNode[] = [];

  if (doc.textContent === "") {
    return empty;
  }

  doc.descendants((node: DocNode) => {
    if (node.isInline) {
      return false;
    }

    if (node.textContent === "") {
      empty.push(node);
      return false;
    }
  });

  return empty;
}

/**
 * Returns the schema every text editor uses, e.g. to read a document without creating an editor. Built once, since its
 * node types don't depend on an editor's settings.
 *
 * @returns {Schema} The schema.
 */
export function getTextEditorSchema(): Schema {
  schema ??= getSchema(createExtensions({ getAppearance: () => undefined }));

  return schema;
}

/**
 * Why a document with these parse issues can't be saved: saving would turn them into wrong data.
 *
 * @param {StandoffParseIssue[]} issues - The parse issues.
 * @returns {string | undefined} The reason, `undefined` if it can be saved.
 */
function getSaveBlockedReason(issues: StandoffParseIssue[]): string | undefined {
  const has = (code: string): boolean => issues.some((issue) => issue.severity === "error" && issue.code === code);

  if (has(PARSE_ISSUE_CODE.STRUCTURE_DROPPED)) {
    return "Saving is disabled, since some structure elements don't fit into the document structure.";
  } else if (has(PARSE_ISSUE_CODE.SELECTOR_INVALID)) {
    return "Saving is disabled, since some annotations have no valid position in the text.";
  } else if (has(PARSE_ISSUE_CODE.TEXT_MISMATCH)) {
    return "Saving is disabled, since the displayed text differs from the saved text.";
  }

  return undefined;
}

createTextEditor satisfies ContentEditorFactory<
  TextEditorContent,
  ModelContext,
  TextEditorSettings,
  TextEditorRequest,
  TextEditor
>;
