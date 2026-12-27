<script setup lang="ts">
import { type ComponentPublicInstance, ComputedRef, computed, nextTick, onUnmounted, ref, watch } from "vue";
import { RouteLocationNormalizedLoaded, useRoute, useRouter, onBeforeRouteUpdate, onBeforeRouteLeave } from "vue-router";
import ConfirmDialog from "primevue/confirmdialog";
import { useConfirm } from "primevue/useconfirm";
import type { ConfirmationOptions } from "primevue/confirmationoptions";
import { useEventListener, useTitle } from "@vueuse/core";
import EditorAnnotationPanel from "../components/EditorAnnotationPanel.vue";
import EditorSidebar from "../components/EditorSidebar.vue";
import EditorHeader from "../components/EditorHeader.vue";
import EditorActionButtonsPane from "../components/EditorActionButtonsPane.vue";
import EditorError from "../components/EditorError.vue";
import EditorResizer from "../components/EditorResizer.vue";
import BlockClassificationLines from "../components/BlockClassificationLines.vue";
import EditorMetadata from "../components/EditorMetadata.vue";
import LoadingSpinner from "../components/LoadingSpinner.vue";
import { Annotation, ContentNode, EditGraph, Fingerprint, ModelAttribute, WriteResponse } from "../models/types.ts";
import { useTextStore } from "../store/text.ts";
import { useAppStore } from "../store/app.ts";
import PageOverlay from "../components/PageOverlay.vue";
import { useTiptapStore } from "../store/tiptap.ts";
import EditorAnnotationButtonPane from "../components/EditorAnnotationButtonPane.vue";
import { Node as DocNode } from "@tiptap/pm/model";
import { useConfigStore } from "../store/config.ts";
import EditorToC from "../components/EditorToC.vue";
import { cloneDeep } from "../utils/helper/helper.ts";
import { getErrorMessage } from "../utils/helper/error.ts";
import AppError from "../errors/app.error.ts";
import {
  PARSE_ISSUE_CODE,
  type ParseIssueCode,
  type IncompleteStructuralNode,
  type StandoffParseIssue,
  createAnnotationChangeCollector,
  findNodePosByUuid,
  normalizeAnnotation,
} from "../editors/text/src";
import { isNativeType } from "../editors/text/src/config/constants";
import { toContentSaveGraph } from "../utils/helper/writePayload.ts";
import { stampFingerprints } from "../utils/helper/editGraph.ts";
import {
  getClassifierRef,
  getMediumAttributeName,
  getSystemAttributes,
  isVisible,
  validateValue,
} from "../utils/helper/modelHelper.ts";
import { useEditStructuralAnnotation } from "../composables/useEditStructuralAnnotation.ts";
import { useAnnotateSelection } from "../composables/useAnnotateSelection.ts";
import { Editor } from "@tiptap/core";

interface SidebarConfig {
  isCollapsed: boolean;
  resizerActive: boolean;
  width: number;
}
const route: RouteLocationNormalizedLoaded = useRoute();
const router = useRouter();
const confirm: ReturnType<typeof useConfirm> = useConfirm();
const textUuid = computed<string>(() => route.params.uuid as string);

/** Aborts the load of the previous text when another one is opened. */
let loadController: AbortController | null = null;

/** Fingerprints of the Content and its annotations as last loaded or saved, by uuid. The editor's copies can be stale. */
const fingerprints = new Map<string, Fingerprint>();

const {
  textEditor,
  initialStructuralAnnotations,
  initialAnnotations,
  tiptap,
  destroyTiptap,
  hasUnsavedChanges,
  incompleteStructuralNodes,
  initializeTiptap,
  resetToInitialState,
  setNewInitialState,
} = useTiptapStore();

const { getContentAttributes, getShapeOfNative, getModelContext } = useConfigStore();
const { openStructuralAnnotationEditor } = useEditStructuralAnnotation();
const { annotateByShapeRef } = useAnnotateSelection();

onUnmounted(() => destroyTiptap());

onBeforeRouteUpdate(() => preventUserFromRouteLeaving());
onBeforeRouteLeave(() => preventUserFromRouteLeaving());

useEventListener("mouseup", handleMouseUp);
useEventListener("mousedown", handleMouseDown);
useEventListener("beforeunload", handleBeforeUnload);

// Initial page load
const isLoading = ref<boolean>(true);
/** Error of loading the annotations or building the editor, after the text itself was loaded */
const editorLoadError = ref<Error | null>(null);
/** Why the text can't be shown, if it can't */
const loadError = computed<Error | null>(() => textFetchError.value ?? editorLoadError.value);
const isValidText = computed<boolean>(() => !loadError.value);

// For fetch during save/cancel action
const asyncOperationRunning = ref<boolean>(false);

const { api, addToastMessage } = useAppStore();

const { error: textFetchError, text, initialText, fetchAndInitializeText } = useTextStore();

useTitle(computed(() => `Text | ${text.value?.nodeLabels.join(", ") ?? ""}`));

/** The visible properties of the Content, edited in the metadata section and saved with the text. The body is the editor's. */
const propertyFields = computed<ModelAttribute[]>(() => {
  const content: ContentNode | null = text.value;

  if (!content) {
    return [];
  }

  const textAttribute: string | undefined = getMediumAttributeName(getModelContext(), content);

  return getContentAttributes(content).filter(
    (field) => field.attribute.name !== textAttribute && isVisible(getModelContext(), field),
  );
});

const resizerWidth = 5;

const mainWidth: ComputedRef<number> = computed(() => {
  const leftSidebarWidth: number = sidebars.value.left.isCollapsed ? 0 : sidebars.value.left.width;
  const rightSidebarWidth: number = sidebars.value.right.isCollapsed ? 0 : sidebars.value.right.width;
  return window.innerWidth - leftSidebarWidth - rightSidebarWidth - resizerWidth * 2;
});

const sidebars = ref<Record<string, SidebarConfig>>({
  left: {
    isCollapsed: false,
    resizerActive: false,
    width: 350,
  },
  right: {
    isCollapsed: false,
    resizerActive: false,
    width: 350,
  },
});

const activeResizer = ref<string>("");

/**
 * What each kind of parse issue means for the user. Shown in the toast (warnings) and in the parse error dialog
 * (errors); `info` issues are not shown.
 */
const PARSE_ISSUE_CONSEQUENCES: Record<ParseIssueCode, string> = {
  [PARSE_ISSUE_CODE.GAP_CLAMPED]: "The repaired structure is stored with the next save.",
  [PARSE_ISSUE_CODE.WHITESPACE_MERGED]: "The neighbouring structure elements include the whitespace from the next save on.",
  [PARSE_ISSUE_CODE.STRUCTURE_DROPPED]: "Saving would delete these structure elements, so saving is disabled.",
  [PARSE_ISSUE_CODE.SELECTOR_INVALID]: "These annotations can't be shown, and saving would delete them, so saving is disabled.",
  [PARSE_ISSUE_CODE.TEXT_MISMATCH]:
    "Annotations may be shown at the wrong place, and saving would store the wrong text, so saving is disabled.",
  [PARSE_ISSUE_CODE.ANNOTATION_SHAPE_UNCONFIGURED]:
    "Saving removes the data of these annotations that the guidelines don't define.",
};

/** The parse errors of the current document, displayed in the parse error dialog. */
const parseErrors = ref<StandoffParseIssue[]>([]);

/** Why the document can't be saved, `undefined` if it can. Parse errors that saving would turn into wrong data block it. */
const saveBlockedReason = computed<string | undefined>(() => {
  if (parseErrors.value.some((e) => e.code === PARSE_ISSUE_CODE.STRUCTURE_DROPPED)) {
    return "Saving is disabled, since some structure elements don't fit into the document structure.";
  } else if (parseErrors.value.some((e) => e.code === PARSE_ISSUE_CODE.SELECTOR_INVALID)) {
    return "Saving is disabled, since some annotations have no valid position in the text.";
  } else if (parseErrors.value.some((e) => e.code === PARSE_ISSUE_CODE.TEXT_MISMATCH)) {
    return "Saving is disabled, since the displayed text differs from the saved text.";
  }

  return undefined;
});

/** The consequences of the current parse errors, one per kind of error. */
const parseErrorConsequences = computed<string[]>(() =>
  [...new Set(parseErrors.value.map((e) => e.code))].map((code) => PARSE_ISSUE_CONSEQUENCES[code]),
);

/**
 * Sets the Content's MODIFIED_AT attribute to the time the server stamped on the save, which the write response only
 * carries as `stampedAt`.
 *
 * @param {ContentNode} content - The Content.
 * @param {string} stampedAt - The time of the save.
 * @returns {void} This function does not return any value.
 */
function takeModifiedAt(content: ContentNode, stampedAt: string): void {
  const context = getModelContext();
  const classifierRef: string | null = getClassifierRef(context, content);
  const name: string | undefined = classifierRef
    ? getSystemAttributes(context, classifierRef).MODIFIED_AT?.attribute.name
    : undefined;

  if (name) {
    (content.properties as unknown as Record<string, unknown>)[name] = stampedAt;
  }
}

function cleanUpAfterSave(
  updatedText: ContentNode,
  updatedAnnotations: { annotations: Annotation[]; structureElements: Annotation[] },
  deletedOrphans: string[],
): void {
  initialText.value = cloneDeep(updatedText);

  // Only the text itself, so metadata edited during the save stays an unsaved change
  if (text.value) {
    text.value.properties.text = updatedText.properties.text;
  }

  const savedAnnotations: Map<string, Annotation> = cleanUpAnnotations(
    updatedAnnotations.annotations,
    initialAnnotations.value,
    deletedOrphans,
  );
  const savedStructuralAnnotations: Map<string, Annotation> = cleanUpAnnotations(
    updatedAnnotations.structureElements,
    initialStructuralAnnotations.value,
    deletedOrphans,
  );

  // Needs to happen before the new initial state is set, since the document is part of it. Range annotations are
  // updated in their decorations, zero-points and structural annotations in the document.
  tiptap.value?.commands.applySavedAnnotations(savedAnnotations);
  tiptap.value?.commands.applySavedDocAnnotations(savedStructuralAnnotations, deletedOrphans);

  setNewInitialState();
}

/**
 * Updates the initial annotations to the saved state.
 *
 * @param {Annotation[]} updatedAnnotations - The saved annotations, including the deleted ones.
 * @param {Map<string, Annotation> | undefined} initial - The initial annotations of the same kind, changed in place.
 * @param {string[]} deletedOrphans - uuids of the annotations the server deleted as orphans.
 * @returns {Map<string, Annotation>} The saved (not deleted) annotations by uuid, to be written back into the editor.
 */
function cleanUpAnnotations(
  updatedAnnotations: Annotation[],
  initial: Map<string, Annotation> | undefined,
  deletedOrphans: string[],
): Map<string, Annotation> {
  const saved = new Map<string, Annotation>();

  updatedAnnotations.forEach((annotation: Annotation) => {
    const uuid: string = annotation.node.properties.uuid;

    if (annotation.status === "deleted") {
      initial?.delete(uuid);
    } else {
      // Two separate clones, since the editor takes over the annotation object itself
      initial?.set(uuid, normalizeAnnotation(annotation, deletedOrphans));
      saved.set(uuid, normalizeAnnotation(annotation, deletedOrphans));
    }
  });

  return saved;
}

/**
 * Checks that no structural annotation (paragraph, line break, ...) lacks required or valid values, since the server
 * would reject the whole save. Otherwise names them in a toast and moves the caret to the first one.
 *
 * @returns {boolean} `true` if all structural annotations can be saved.
 */
function checkStructuralAnnotations(): boolean {
  const incomplete: IncompleteStructuralNode[] = incompleteStructuralNodes.value;

  if (incomplete.length === 0) {
    return true;
  }

  console.warn(
    "Structure elements with missing or invalid values:",
    incomplete.map(({ type, uuid, problems }) => `${type} ${uuid}: ${problems.join(", ")}`),
  );

  const types: string = [...new Set(incomplete.map(({ type }) => type))].join(", ");

  addToastMessage({
    severity: "warn",
    summary: "Missing values",
    detail: `${incomplete.length} structure element(s) (${types}) lack required or valid values. Please fill them in before saving.`,
    life: 5000,
  });

  const pos: number | null = tiptap.value ? findNodePosByUuid(tiptap.value.state.doc, incomplete[0].uuid) : null;

  if (tiptap.value && pos !== null) {
    tiptap.value.chain().focus().setTextSelection(pos).scrollIntoView().run();
  }

  return false;
}

function getEmptyNodes(): DocNode[] {
  const emptyNodes: DocNode[] = [];

  // An empty text is saved without blocks, ProseMirror's placeholder paragraph isn't one
  if (!tiptap.value || tiptap.value.state.doc.textContent === "") {
    return emptyNodes;
  }

  tiptap.value.state.doc.descendants((node: DocNode) => {
    if (node.isInline) {
      return false;
    }

    if (!node.isText && node.textContent === "") {
      emptyNodes.push(node);
      return false;
    }
  });

  return emptyNodes;
}

async function handleSaveChanges(): Promise<void> {
  if (asyncOperationRunning.value || saveBlockedReason.value || !tiptap.value || !text.value) {
    return;
  }

  const nodesWithoutChildrenOrText = getEmptyNodes();
  const joined: string = nodesWithoutChildrenOrText
    .map((n) => (isNativeType(n.type.name) ? getShapeOfNative(n.type.name)?.type : undefined) ?? n.type.name)
    .join(",");

  if (nodesWithoutChildrenOrText.length > 0) {
    console.warn("Some nodes have no text: ", joined);

    addToastMessage({
      severity: "warn",
      summary: "Empty structure elements",
      detail: "Some structure elements contain no text. Please delete them or add text: " + joined,
      life: 3000,
    });

    return;
  }

  if (!checkStructuralAnnotations() || !checkProperties(text.value)) {
    return;
  }

  asyncOperationRunning.value = true;

  // Keep editor instance in this variable.
  const editor: Editor = tiptap.value;

  editor.setEditable(false, false);

  try {
    // Inside the try, so a conversion error aborts the save with a message
    const affectedAnnotations = createAnnotationChangeCollector(tiptap.value.state, {
      annotations: initialAnnotations.value,
      structuralAnnotations: initialStructuralAnnotations.value,
    }).collectAnnotationChanges();

    const { structureElements, annotations } = affectedAnnotations;

    // All properties, since the save replaces the stored ones
    const savedContent: ContentNode = {
      properties: {
        ...cloneDeep(text.value.properties),
        text: tiptap.value.state.doc.textContent,
      },
      nodeLabels: [...text.value.nodeLabels],
      classifierRef: text.value.classifierRef,
      // Read-time counts, kept for the metadata panel; writes ignore them
      meta: text.value.meta,
    };

    const graph: EditGraph = toContentSaveGraph(getModelContext(), savedContent, [...structureElements, ...annotations]);

    stampFingerprints(graph, fingerprints);

    const result: WriteResponse = await api.saveGraph(graph);

    Object.entries(result.fingerprints).forEach(([uuid, fingerprint]) => fingerprints.set(uuid, fingerprint));
    takeModifiedAt(savedContent, result.stampedAt);

    if (text.value) {
      takeModifiedAt(text.value, result.stampedAt);
    }

    // Update all initial values: Annotations, structuralAnnotations and text
    cleanUpAfterSave(savedContent, affectedAnnotations, result.deletedOrphans);

    showMessage("success");
  } catch (error: unknown) {
    showMessage("error", getErrorMessage(error, "The changes could not be saved."));
    console.error("Error updating text:", error);
  } finally {
    editor.setEditable(true, false);
    asyncOperationRunning.value = false;
  }
}

function handleCancelChanges(): void {
  if (asyncOperationRunning.value) {
    return;
  }

  text.value = cloneDeep(initialText.value);

  resetToInitialState();
}

function toggleSidebar(position: "left" | "right", wasCollapsed: boolean): void {
  const sidebar = sidebars.value[position];
  sidebar.isCollapsed = !wasCollapsed;
}

function handleResize(event: MouseEvent): void {
  const sidebar: SidebarConfig = sidebars.value[activeResizer.value];
  sidebar.width = activeResizer.value === "left" ? event.clientX : window.innerWidth - event.clientX;
}

function handleMouseDown(event: MouseEvent): void {
  if (!(event.target as Element).classList.contains("resizer")) {
    return;
  }

  const side: string | null = (event.target as Element).getAttribute("resizer-id");

  if (!side || !(side === "left" || side === "right")) {
    return;
  }

  event.preventDefault();

  activeResizer.value = side;

  window.addEventListener("mousemove", handleResize);
}

function handleMouseUp(): void {
  activeResizer.value = "";
  window.removeEventListener("mousemove", handleResize);
}

function handleBeforeUnload(event: BeforeUnloadEvent): void {
  preventUserFromPageLeaving(event);
}

/**
 * Informs the user about problems that were found while the document was parsed.
 *
 * Warnings (the document was repaired, nothing is lost) are only shown as a toast. Errors (the document does not
 * match the stored data or contains annotations of unconfigured types, so saving it can corrupt the stored data)
 * open a dialog in which the user decides whether to continue or to leave the editor.
 *
 * @param {StandoffParseIssue[]} issues - The problems returned by the parser.
 * @returns {void} This function does not return any value.
 */
function showParseIssues(issues: StandoffParseIssue[]): void {
  const warnings: StandoffParseIssue[] = issues.filter((i) => i.severity === "warning");
  const errors: StandoffParseIssue[] = issues.filter((i) => i.severity === "error");

  if (warnings.length > 0) {
    addToastMessage({
      severity: "warn",
      summary: "Document structure was repaired",
      detail:
        `${warnings.length} text passage(s) belonged to no structure element and were merged into a neighbouring one. ` +
        PARSE_ISSUE_CONSEQUENCES[PARSE_ISSUE_CODE.GAP_CLAMPED],
      life: 6000,
    });
  }

  parseErrors.value = errors;

  if (errors.length > 0) {
    const options: ConfirmationOptions & { closeOnEscape: boolean } = {
      header: "Problems found in this document",
      message: errors.map((e) => e.message).join(" "),
      closeOnEscape: false,
      rejectProps: { label: "Back to overview", severity: "secondary", autofocus: true },
      acceptProps: { label: "Open anyway", severity: "danger" },
      reject: () => void router.push("/"),
    };

    confirm.require(options);
  }
}

function showMessage(result: "success" | "error", detail: string = "") {
  addToastMessage({
    severity: result,
    summary: result === "success" ? "Changes saved successfully" : "Error saving changes",
    detail,
    life: result === "success" ? 2000 : 8000,
  });
}

/**
 * Checks the Content's visible properties against the model and warns about the invalid ones.
 *
 * @param {ContentNode} content - The Content with its current properties.
 * @returns {boolean} Whether all properties are valid.
 */
function checkProperties(content: ContentNode): boolean {
  const invalidFields: ModelAttribute[] = propertyFields.value.filter(
    (field) => validateValue(getModelContext(), field, content.properties[field.attribute.name]).length > 0,
  );

  if (invalidFields.length > 0) {
    addToastMessage({
      severity: "warn",
      summary: "Invalid metadata",
      detail: "Please correct these values first: " + invalidFields.map((field) => field.attribute.name).join(", "),
      life: 3000,
    });
  }

  return invalidFields.length === 0;
}

/**
 * Whether the text or annotations in the editor, or the Content's properties, differ from the saved state.
 *
 * @returns {boolean} Whether there are unsaved changes.
 */
function hasUnsavedEditorChanges(): boolean {
  return hasUnsavedChanges() || hasUnsavedPropertyChanges();
}

/**
 * Whether a property of the Content differs from its saved value. A missing property equals `null`.
 *
 * @returns {boolean} Whether a property changed.
 */
function hasUnsavedPropertyChanges(): boolean {
  const current: Record<string, unknown> = text.value?.properties ?? {};
  const saved: Record<string, unknown> = initialText.value?.properties ?? {};
  const names = new Set<string>([...Object.keys(current), ...Object.keys(saved)]);

  return [...names].some((name) => JSON.stringify(current[name] ?? null) !== JSON.stringify(saved[name] ?? null));
}

/**
 * Moves the editor into its element once the element is rendered.
 *
 * @param {Element | ComponentPublicInstance | null} element - The rendered element, `null` when it is removed.
 * @returns {void} This function does not return any value.
 */
function mountEditor(element: Element | ComponentPublicInstance | null): void {
  if (element instanceof HTMLElement) {
    textEditor.value?.mount(element);
  }
}

function preventUserFromPageLeaving(event: BeforeUnloadEvent): void {
  if (!isValidText.value) {
    return;
  }

  if (!hasUnsavedEditorChanges()) {
    return;
  }

  event.preventDefault();
}

function preventUserFromRouteLeaving(): boolean {
  if (asyncOperationRunning.value) {
    return false;
  }

  if (!isValidText.value) {
    return true;
  }

  if (!hasUnsavedEditorChanges()) {
    return true;
  }

  // TODO: Use PrimeVue confirmation dialog instead of browser default?
  const answer: boolean = window.confirm("Do you really want to leave? you have unsaved changes");

  // cancel the navigation and stay on the same page
  if (!answer) {
    return false;
  }

  return true;
}

watch(
  textUuid,
  async () => {
    loadController?.abort();
    loadController = new AbortController();

    const { signal } = loadController;

    isLoading.value = true;
    editorLoadError.value = null;

    // TODO: This needs refactoring. Centralize fetches, split fetch/initialize logic
    await fetchAndInitializeText(textUuid.value, { signal });

    if (signal.aborted) {
      return;
    }

    if (!isValidText.value || !text.value) {
      isLoading.value = false;
      return;
    }

    let parseIssues: StandoffParseIssue[];

    try {
      const fetchedAnnotations: Annotation[] = await api.getAnnotations(textUuid.value, {}, signal);

      if (signal.aborted) {
        return;
      }

      fingerprints.clear();
      [text.value, ...fetchedAnnotations.flatMap((annotation) => [annotation.node, ...annotation.nodes])].forEach((node) => {
        if (node.fingerprint) {
          fingerprints.set(node.properties.uuid, node.fingerprint);
        }
      });

      const standoffObject = { text: text.value.properties.text, annotations: fetchedAnnotations };

      parseIssues = initializeTiptap(text.value, standoffObject, {
        onHardBreakMarkerClick: openStructuralAnnotationEditor,
        onAnnotationShortcut: annotateByShapeRef,
      });
    } catch (error: unknown) {
      if (signal.aborted) {
        return;
      }

      console.error("Error loading the text:", error);
      editorLoadError.value = error instanceof Error ? error : new AppError("The text could not be loaded.", { cause: error });

      return;
    } finally {
      if (!signal.aborted) {
        isLoading.value = false;
      }
    }

    // The confirm dialog is part of the editor layout, which is only rendered once loading has finished
    await nextTick();

    if (signal.aborted) {
      return;
    }

    showParseIssues(parseIssues);
  },
  { immediate: true },
);
</script>

<template>
  <PageOverlay v-if="isLoading === true">
    <LoadingSpinner />
  </PageOverlay>
  <EditorError v-else-if="loadError" :uuid="textUuid" :error="loadError" />
  <div v-else class="page-container flex h-full">
    <PageOverlay v-if="asyncOperationRunning">
      <LoadingSpinner />
    </PageOverlay>
    <ConfirmDialog :closable="false" class="w-136 max-w-[calc(100vw-2rem)]" :pt="{ footer: { class: 'flex justify-center!' } }">
      <template #message>
        <div class="flex flex-col gap-3">
          <div
            v-for="(error, index) in parseErrors"
            :key="index"
            class="flex items-start gap-3 text-sm rounded-md border border-(--p-red-200) bg-(--p-red-50) p-3 text-sm text-(--p-red-700)"
          >
            <i class="icon-alert-triangle mt-0.5 shrink-0 text-xl" aria-hidden="true" />
            <span>{{ error.message }}</span>
          </div>
          <div
            v-for="consequence in parseErrorConsequences"
            :key="consequence"
            class="rounded-md border border-(--p-yellow-300) bg-(--p-yellow-50) p-3 text-sm text-(--p-yellow-900)"
          >
            {{ consequence }}
          </div>
          <p class="text-center">Do you want to open the document anyway?</p>
        </div>
      </template>
    </ConfirmDialog>

    <EditorSidebar position="left" :is-collapsed="sidebars['left'].isCollapsed === true" :width="sidebars['left'].width">
      <EditorMetadata
        v-if="text && initialText"
        v-model:properties="text.properties"
        :fields="propertyFields"
        :saved-content="initialText"
      />
      <EditorToC />
    </EditorSidebar>
    <EditorResizer
      position="left"
      :is-active="activeResizer === 'left'"
      :default-width="resizerWidth"
      :sidebar-is-collapsed="sidebars['left'].isCollapsed === true"
      @toggle-sidebar="toggleSidebar"
    />
    <section class="main flex flex-col grow min-w-0 px-4 pb-0 pt-4" :style="{ width: mainWidth + 'px' }">
      <EditorHeader ref="labelInputRef" />
      <EditorAnnotationButtonPane />
      <BlockClassificationLines />

      <div v-if="tiptap" id="editor" :ref="mountEditor" spellcheck="false" />

      <EditorActionButtonsPane
        :disabled="asyncOperationRunning"
        :save-blocked-reason="saveBlockedReason"
        @save="handleSaveChanges"
        @cancel="handleCancelChanges"
        @log-json="console.log(tiptap?.state.doc)"
        @log-text="console.log(tiptap?.state.doc.textContent)"
      />
    </section>
    <EditorResizer
      position="right"
      :is-active="activeResizer === 'right'"
      :default-width="resizerWidth"
      :sidebar-is-collapsed="sidebars['right'].isCollapsed === true"
      @toggle-sidebar="toggleSidebar"
    />
    <EditorSidebar position="right" :is-collapsed="sidebars['right'].isCollapsed === true" :width="sidebars['right'].width">
      <EditorAnnotationPanel />
    </EditorSidebar>
  </div>
</template>

<style>
.highlight,
.highlight * {
  background-color: yellow !important;
}
</style>
