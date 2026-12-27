import {
  type ComputedRef,
  type InjectionKey,
  type Ref,
  type ShallowRef,
  computed,
  inject,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  triggerRef,
  watch,
} from "vue";
import type { Editor } from "@tiptap/core";
import type { Annotation, ContentNode } from "../models/types";
import {
  type BlockClassificationRange,
  type EditorSettings,
  type IncompleteStructuralNode,
  type SpecialCharacterGroup,
  type StandoffParseIssue,
  type TextEditor,
  type TextEditorContent,
  type TextEditorRequest,
  type TextEditorState,
  type ToCItem,
  createTextEditor,
  resolveSpecialCharacterGroups,
} from "../editors/text/src";
import { DEFAULT_DISPLAY_SETTINGS } from "../editors/text/src/config/editor";
import { BUILTIN_SPECIAL_CHARACTER_GROUPS } from "../editors/text/src/config/specialCharacters";
import { type TextEditorShapes, useConfigStore } from "../store/config";
import { getClassifierRef, shapeRefOf } from "../utils/helper/modelHelper";

/**
 * One text editor and the host state around it. Created by the component that shows the editor, see
 * {@linkcode useTextEditor}; its parts (annotation bar, filter, ToC, ...) get it with {@linkcode injectTextEditor}.
 */
export interface TextEditorScope {
  /**
   * The editor, `null` until {@linkcode TextEditorScope.load} created one. Triggered on every transaction, so computeds
   * that read its `state` update.
   */
  editor: ShallowRef<TextEditor | null>;
  /**
   * The editor's Tiptap instance, for host code that still calls Tiptap directly. Triggered like `editor`.
   */
  tiptap: ShallowRef<Editor | null>;
  /** The annotation shapes the editor offers, from the Content type of the loaded Content */
  shapes: ComputedRef<TextEditorShapes>;
  /** The refs of the shapes whose annotations are shown. All of them after loading. */
  selectedShapeRefs: Ref<string[]>;
  areAllShapesSelected: ComputedRef<boolean>;
  /** Block decorations and formatting marks */
  displaySettings: Ref<EditorSettings>;
  /** The groups of the special characters picker, from `editors.text.specialCharacters` */
  specialCharacterGroups: ShallowRef<SpecialCharacterGroup[]>;
  // Mirrors of the editor's state, replaced (never mutated) on its events
  activeBlockKeys: ShallowRef<ReadonlySet<string>>;
  blockClassificationRanges: ShallowRef<BlockClassificationRange[]>;
  incompleteStructuralNodes: ShallowRef<IncompleteStructuralNode[]>;
  /** The range annotations as last loaded or saved, by uuid */
  savedAnnotations: ShallowRef<Map<string, Annotation> | undefined>;
  /** The structural annotations as last loaded or saved, by uuid */
  savedStructuralAnnotations: ShallowRef<Map<string, Annotation> | undefined>;
  tableOfContent: ShallowRef<ToCItem[]>;
  destroy(): void;
  /**
   * Creates the editor of a Content, replacing the current one, and selects all its shapes in the filter.
   *
   * @returns {StandoffParseIssue[]} The problems found while parsing, empty when the document was parsed cleanly.
   */
  load(content: ContentNode, standoff: TextEditorContent, onRequest?: (request: TextEditorRequest) => void): StandoffParseIssue[];
  selectAllShapes(): void;
  /** Selects the given shapes, or deselects them if all are selected already. */
  toggleShapes(shapeRefs: string[]): void;
}

const TEXT_EDITOR_KEY: InjectionKey<TextEditorScope> = Symbol("textEditor");

/**
 * Returns the text editor scope of the nearest component that created one with {@linkcode useTextEditor}.
 *
 * @returns {TextEditorScope} The scope.
 * @throws {Error} If no ancestor created a scope.
 */
export function injectTextEditor(): TextEditorScope {
  const scope: TextEditorScope | undefined = inject(TEXT_EDITOR_KEY);

  if (!scope) {
    throw new Error("No text editor scope found: an ancestor component has to call useTextEditor().");
  }

  return scope;
}

/**
 * Creates a text editor scope and provides it to the component's subtree. The editor is created by `load` and
 * destroyed with the component. Which parts of the editor UI are shown is the component's decision.
 *
 * @returns {TextEditorScope} The scope, also for the component itself, since it can't inject its own scope.
 */
export function useTextEditor(): TextEditorScope {
  const { getModelContext, getTextAnnotationAppearance, getTextEditorShapes } = useConfigStore();

  const editor = shallowRef<TextEditor | null>(null);
  const tiptap = shallowRef<Editor | null>(null);
  const contentTypeRef = shallowRef<string | null>(null);
  const shapes = computed<TextEditorShapes>(() => getTextEditorShapes(contentTypeRef.value));
  const selectedShapeRefs = ref<string[]>([]);
  const areAllShapesSelected = computed<boolean>(() => selectedShapeRefs.value.length === shapes.value.all.length);
  const displaySettings = ref<EditorSettings>(structuredClone(DEFAULT_DISPLAY_SETTINGS));
  const specialCharacterGroups = shallowRef<SpecialCharacterGroup[]>([]);
  const activeBlockKeys = shallowRef<ReadonlySet<string>>(new Set());
  const blockClassificationRanges = shallowRef<BlockClassificationRange[]>([]);
  const incompleteStructuralNodes = shallowRef<IncompleteStructuralNode[]>([]);
  const savedAnnotations = shallowRef<Map<string, Annotation>>();
  const savedStructuralAnnotations = shallowRef<Map<string, Annotation>>();
  const tableOfContent = shallowRef<ToCItem[]>([]);

  watch(selectedShapeRefs, (shapeRefs) => editor.value?.commands.setFilter(shapeRefs));
  watch(displaySettings, (settings) => editor.value?.commands.setDisplaySettings(settings), { deep: true });

  onScopeDispose(destroy);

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

  function destroy(): void {
    editor.value?.destroy();
    editor.value = null;
    tiptap.value = null;
  }

  function load(
    content: ContentNode,
    standoff: TextEditorContent,
    onRequest?: (request: TextEditorRequest) => void,
  ): StandoffParseIssue[] {
    // The editor of a previously loaded Content would otherwise keep its listeners
    destroy();

    contentTypeRef.value = getClassifierRef(getModelContext(), content);
    selectedShapeRefs.value = shapes.value.all.map(shapeRefOf);

    const created: TextEditor = createTextEditor({
      content: standoff,
      settings: {
        getAppearance: getTextAnnotationAppearance,
        annotationShortcuts: shapes.value.shortcuts,
        filter: [...selectedShapeRefs.value],
        displaySettings: { ...displaySettings.value },
      },
      onRequest,
    });

    created.on("create", syncDocumentData);
    created.on("update", syncDocumentData);
    created.on("selectionUpdate", () => (activeBlockKeys.value = created.state.getActiveBlockKeys()));
    created.on("resize", () => (blockClassificationRanges.value = created.state.getBlockClassificationRanges()));
    created.on("transaction", triggerEditor);

    savedAnnotations.value = created.state.getSavedAnnotations();
    savedStructuralAnnotations.value = created.state.getSavedStructuralAnnotations();
    specialCharacterGroups.value = buildSpecialCharacterGroups();

    editor.value = created;
    tiptap.value = created.tiptap;

    return [...created.state.parseIssues];
  }

  function selectAllShapes(): void {
    selectedShapeRefs.value = areAllShapesSelected.value ? [] : shapes.value.all.map(shapeRefOf);
  }

  /** Takes over the data the editor derives from its document. */
  function syncDocumentData(): void {
    const state: TextEditorState | undefined = editor.value?.state;

    if (!state) {
      return;
    }

    tableOfContent.value = state.getToC();
    activeBlockKeys.value = state.getActiveBlockKeys();
    incompleteStructuralNodes.value = state.getIncompleteStructuralNodes();
    blockClassificationRanges.value = state.getBlockClassificationRanges();
  }

  function toggleShapes(shapeRefs: string[]): void {
    const selected: string[] = selectedShapeRefs.value;

    if (shapeRefs.every((shapeRef) => selected.includes(shapeRef))) {
      selectedShapeRefs.value = selected.filter((shapeRef) => !shapeRefs.includes(shapeRef));
    } else {
      selectedShapeRefs.value = [...new Set([...selected, ...shapeRefs])];
    }
  }

  /**
   * Re-runs what reads the editor's state. Two animation frames later, as Tiptap's Vue binding does, so the view's DOM
   * is up to date.
   */
  function triggerEditor(): void {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        triggerRef(editor);
        triggerRef(tiptap);
      }),
    );
  }

  const scope: TextEditorScope = {
    editor,
    tiptap,
    shapes,
    selectedShapeRefs,
    areAllShapesSelected,
    displaySettings,
    specialCharacterGroups,
    activeBlockKeys,
    blockClassificationRanges,
    incompleteStructuralNodes,
    savedAnnotations,
    savedStructuralAnnotations,
    tableOfContent,
    destroy,
    load,
    selectAllShapes,
    toggleShapes,
  };

  provide(TEXT_EDITOR_KEY, scope);

  return scope;
}
