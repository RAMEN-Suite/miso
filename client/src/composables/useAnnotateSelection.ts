import { useDialog } from "primevue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { Annotation, ModelAnnotationShape } from "../models/types";
import { useConfigStore } from "../store/config";
import { useAppStore } from "../store/app";
import { type TextEditorScope, injectTextEditor } from "./useTextEditor";
import { useCreateAnnotation } from "./useCreateAnnotation";
import { AnnotationRangeError, type Range } from "../editors/text/src";
import ShortcutError from "../errors/shortcut.error";
import { getErrorMessage } from "../utils/helper/error";
import { findShape, shapeRefOf } from "../utils/helper/modelHelper";
import { ANNOTATION_MODAL_PROPS } from "../config/modals";
import AnnotationDetailsModal from "../components/AnnotationDetailsModal.vue";

/**
 * Annotates the editor selection (annotation buttons and configured shortcuts). Needs to be called in a component's
 * setup, since it opens a dialog.
 *
 * @param {TextEditorScope} scope - The editor scope, the nearest provided one by default.
 * @returns The functions to annotate the selection with an inline or block classification shape, or by shape ref alone.
 */
export function useAnnotateSelection(scope: TextEditorScope = injectTextEditor()) {
  const { editor, selectedShapeRefs } = scope;
  const { annotationHasConstraints, getAnnotationRepresentation, getModelContext } = useConfigStore();
  const { addToastMessage, createModalInstance, destroyModalInstance } = useAppStore();
  const { createTextAnnotation: createAnnotation } = useCreateAnnotation("Content");

  const dialog: ReturnType<typeof useDialog> = useDialog();

  /**
   * Checks if the annotation shape is enabled by verifying if it is included in the selected options. If not, an `ShortcutError` is thrown.
   *
   * @param {ModelAnnotationShape} shape - The annotation shape.
   * @throws {ShortcutError} If the annotation shape is not enabled in the current filter settings.
   * @returns {boolean} True if the annotation shape is enabled.
   */
  function isShapeEnabled(shape: ModelAnnotationShape): boolean {
    if (!selectedShapeRefs.value.includes(shapeRefOf(shape))) {
      throw new ShortcutError(
        `Annotations of type "${shape.type}" are not enabled currently. Use the Filter component to enable the type.`,
      );
    }

    return true;
  }

  /**
   * Shows the expected errors of an annotation attempt as a toast, and logs unexpected ones.
   *
   * @param {unknown} error - The caught error.
   * @returns {void} This function does not return any value.
   */
  function showAnnotationError(error: unknown): void {
    if (error instanceof AnnotationRangeError) {
      addToastMessage({
        severity: "warn",
        summary: "Invalid selection",
        detail: error.message,
        life: 3000,
      });
    } else if (error instanceof ShortcutError) {
      addToastMessage({
        severity: "warn",
        summary: "Annotation type not enabled",
        detail: error.message,
        life: 3000,
      });
    } else {
      console.error("Unexpected error:", error);
      addToastMessage({
        severity: "error",
        summary: "Not annotated",
        detail: getErrorMessage(error, "The annotation could not be created."),
        life: 8000,
      });
    }
  }

  /**
   * Annotates the selection with an inline (range or zero point) annotation. Opens the
   * {@linkcode AnnotationDetailsModal} first if the shape has constraints.
   *
   * @param {{ shape: ModelAnnotationShape }} data - The annotation shape.
   * @returns {void} This function does not return any value.
   */
  function annotateInline(data: { shape: ModelAnnotationShape }): void {
    const selection: Range | undefined = editor.value?.state.getSelection();
    const { shape } = data;

    if (!selection) {
      return;
    }

    try {
      isShapeEnabled(shape);
      editor.value?.state.validateSelection(shape);

      // Captured, since opening the modal collapses the editor selection
      const capturedSelection: Range = selection;

      const newAnnotationTemplate: Annotation = createAnnotation({ shape });

      if (annotationHasConstraints(shape)) {
        const instance: DynamicDialogInstance = dialog.open(AnnotationDetailsModal, {
          props: {
            ...ANNOTATION_MODAL_PROPS,
            header: `Add annotation: ${newAnnotationTemplate.node.properties.type}`,
          },
          data: {
            annotation: newAnnotationTemplate,
            mode: "create",
          },
          emits: {
            onSubmit: (editedAnnotationData: Annotation) => {
              editor.value?.commands.addAnnotation(editedAnnotationData, capturedSelection);
            },
          },
          onClose: () => destroyModalInstance(instance),
        });

        createModalInstance(instance);
      } else {
        editor.value?.commands.addAnnotation(newAnnotationTemplate, capturedSelection);
      }
    } catch (error: unknown) {
      showAnnotationError(error);
    } finally {
      editor.value?.commands.select({ from: selection.to, to: selection.to });
    }
  }

  /**
   * Classifies the blocks in the selection with a block classification type. Opens the
   * {@linkcode AnnotationDetailsModal} first if the shape has constraints.
   *
   * @param {{ shape: ModelAnnotationShape }} data - The annotation shape.
   * @returns {void} This function does not return any value.
   */
  function annotateBlock(data: { shape: ModelAnnotationShape }): void {
    const selection: Range | undefined = editor.value?.state.getSelection();
    const { shape } = data;

    if (!selection) {
      return;
    }

    try {
      isShapeEnabled(shape);
      editor.value?.state.validateSelection(shape);

      // Captured, since opening the modal collapses the editor selection
      const capturedSelection: Range = selection;

      const newAnnotationTemplate: Annotation = createAnnotation({ shape });

      // Like inline annotations: with required properties or references, the modal only lets a complete one through
      if (annotationHasConstraints(shape)) {
        const instance: DynamicDialogInstance = dialog.open(AnnotationDetailsModal, {
          props: {
            ...ANNOTATION_MODAL_PROPS,
            header: `Add annotation: ${newAnnotationTemplate.node.properties.type}`,
          },
          data: {
            annotation: newAnnotationTemplate,
            mode: "create",
          },
          emits: {
            onSubmit: (editedAnnotationData: Annotation) => {
              editor.value?.commands.addAnnotation(editedAnnotationData, capturedSelection);
            },
          },
          onClose: () => destroyModalInstance(instance),
        });

        createModalInstance(instance);
      } else {
        editor.value?.commands.addAnnotation(newAnnotationTemplate, capturedSelection);
      }
    } catch (error: unknown) {
      showAnnotationError(error);
    }
  }

  /**
   * Annotates the selection with the given shape, as block classification or inline annotation depending on its
   * representation. Used for the configured annotation shortcuts.
   *
   * @param {string} shapeRef - The ref of the annotation shape.
   * @returns {void} This function does not return any value.
   */
  function annotateByShapeRef(shapeRef: string): void {
    const shape: ModelAnnotationShape | undefined = findShape(getModelContext(), shapeRef);

    if (!shape) {
      console.error(`No annotation shape found for ref "${shapeRef}"`);
    } else if (getAnnotationRepresentation(shape) === "blockClassification") {
      annotateBlock({ shape });
    } else {
      annotateInline({ shape });
    }
  }

  return { annotateBlock, annotateByShapeRef, annotateInline };
}
