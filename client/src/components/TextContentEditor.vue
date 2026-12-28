<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { useRouter } from "vue-router";
import Button from "primevue/button";
import ConfirmDialog from "primevue/confirmdialog";
import { useConfirm } from "primevue/useconfirm";
import type { ConfirmationOptions } from "primevue/confirmationoptions";
import BlockClassificationLines from "./BlockClassificationLines.vue";
import EditorAnnotationButtonPane from "./EditorAnnotationButtonPane.vue";
import EditorAnnotationPanel from "./EditorAnnotationPanel.vue";
import EditorHeader from "./EditorHeader.vue";
import EditorLayout from "./EditorLayout.vue";
import EditorToC from "./EditorToC.vue";
import AppError from "../errors/app.error.ts";
import { useAppStore } from "../store/app.ts";
import { injectContentSession } from "../composables/useContentSession.ts";
import { useTextEditor } from "../composables/useTextEditor.ts";
import { useEditStructuralAnnotation } from "../composables/useEditStructuralAnnotation.ts";
import { useAnnotateSelection } from "../composables/useAnnotateSelection.ts";
import { PARSE_ISSUE_CODE, type ParseIssueCode, type StandoffParseIssue, type TextEditorRequest } from "../editors/text/src";

const isDevelopment: boolean = import.meta.env.DEV;

const router = useRouter();
const confirm: ReturnType<typeof useConfirm> = useConfirm();
const { addToastMessage } = useAppStore();

const session = injectContentSession();

const textEditorScope = useTextEditor();
const { editor: textEditor } = textEditorScope;

// The scope is passed, since a component can't inject what it provides itself
const { openStructuralAnnotationEditor } = useEditStructuralAnnotation(textEditorScope);
const { annotateByShapeRef } = useAnnotateSelection(textEditorScope);

const editorHost = useTemplateRef<HTMLElement>("editorHost");

watch([textEditor, editorHost], ([editor, host]) => {
  if (editor && host) {
    editor.mount(host);
  }
});

// The session saves, cancels and guards against leaving with this editor
watch(
  textEditor,
  (editor) => {
    session.editor.value = editor;
  },
  { immediate: true },
);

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

/** The consequences of the current parse errors, one per kind of error. */
const parseErrorConsequences = computed<string[]>(() =>
  [...new Set(parseErrors.value.map((e) => e.code))].map((code) => PARSE_ISSUE_CONSEQUENCES[code]),
);

/**
 * Opens what the editor asks for: the form of a line break or the annotation of the selection.
 *
 * @param {TextEditorRequest} request - The editor's request.
 * @returns {void} This function does not return any value.
 */
function handleEditorRequest(request: TextEditorRequest): void {
  if (request.type === "editLineBreak") {
    openStructuralAnnotationEditor(request.uuid);
  } else {
    annotateByShapeRef(request.shapeRef);
  }
}

/**
 * Creates the editor of the session's text.
 *
 * @returns {StandoffParseIssue[]} The problems found while parsing, empty if the editor couldn't be built (then the
 *   session's `loadError` is set).
 */
function loadEditor(): StandoffParseIssue[] {
  const content = session.content.value;

  if (!content) {
    return [];
  }

  try {
    return textEditorScope.load(
      content,
      { text: content.properties.text, annotations: session.annotations.value },
      handleEditorRequest,
    );
  } catch (error: unknown) {
    console.error("Error loading the text:", error);
    session.loadError.value = error instanceof Error ? error : new AppError("The text could not be loaded.", { cause: error });

    return [];
  }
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

const parseIssues: StandoffParseIssue[] = loadEditor();

// The confirm dialog has to be rendered first
onMounted(() => showParseIssues(parseIssues));

onBeforeUnmount(() => {
  if (session.editor.value === textEditor.value) {
    session.editor.value = null;
  }
});
</script>

<template>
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

  <EditorLayout>
    <template #left>
      <EditorToC />
    </template>
    <template #toolbar>
      <EditorHeader />
      <EditorAnnotationButtonPane />
    </template>
    <BlockClassificationLines />
    <div ref="editorHost" class="flex grow min-h-0" />
    <template v-if="isDevelopment" #actions>
      <Button aria-label="Log doc" title="Log doc" severity="info" @click="console.log(textEditor?.state.getDocumentJson())">
        JSON
      </Button>
      <Button aria-label="Log text" title="Log text" severity="info" @click="console.log(textEditor?.state.getText())">
        Text
      </Button>
    </template>
    <template #right>
      <EditorAnnotationPanel />
    </template>
  </EditorLayout>
</template>
