import { useDialog } from "primevue";
import { DynamicDialogInstance } from "primevue/dynamicdialogoptions";
import { Annotation, ModelAnnotationShape, ModelAttribute } from "../models/types";
import { getShapeProperties } from "../utils/helper/modelHelper";
import type { StructuralAnnotation } from "../editors/text/src";
import { type TextEditorScope, injectTextEditor } from "./useTextEditor";
import { useConfigStore } from "../store/config";
import { useAppStore } from "../store/app";
import { ANNOTATION_MODAL_PROPS } from "../config/modals";
import AnnotationDetailsModal from "../components/AnnotationDetailsModal.vue";

/**
 * Edits the annotation of a structural node (paragraph, heading, line break, ...) in the
 * {@linkcode AnnotationDetailsModal}. Needs to be called in a component's setup, since it opens a dialog.
 *
 * @param {TextEditorScope} scope - The editor scope, the nearest provided one by default.
 * @returns The function to open the modal.
 */
export function useEditStructuralAnnotation(scope: TextEditorScope = injectTextEditor()) {
  const { editor } = scope;
  const { getShapeOfNative, getEditorOwnedProperties } = useConfigStore();
  const { createModalInstance, destroyModalInstance } = useAppStore();
  const dialog: ReturnType<typeof useDialog> = useDialog();

  /**
   * Opens the modal for the annotation of the structural node with the given uuid. On submit, the edited annotation
   * replaces the node's annotation, so the change is part of the document (and undoable).
   *
   * Editor-owned properties (e.g. heading level, cell spans) are left out of the form, since they are edited in the
   * editor itself and taken from the node on save.
   *
   * @param {string} uuid - The node's `uuid` attribute.
   * @returns {void} This function does not return any value.
   */
  function openStructuralAnnotationEditor(uuid: string): void {
    const found: StructuralAnnotation | null | undefined = editor.value?.state.getStructuralAnnotation(uuid);
    const shape: ModelAnnotationShape | undefined = found ? getShapeOfNative(found.native) : undefined;

    if (!found || !shape) {
      return;
    }

    const editorOwned: string[] = getEditorOwnedProperties(found.native).map((p) => p.property);
    const isEditableInForm = (field: ModelAttribute): boolean => !editorOwned.includes(field.attribute.name);

    const instance: DynamicDialogInstance = dialog.open(AnnotationDetailsModal, {
      props: {
        ...ANNOTATION_MODAL_PROPS,
        header: `Edit annotation: ${shape.type}`,
      },
      data: {
        annotation: found.annotation,
        propertyFields: getShapeProperties(shape).filter(isEditableInForm),
        mode: "edit",
      },
      emits: {
        onSubmit: (updated: Annotation) => {
          editor.value?.commands.updateStructuralAnnotation(uuid, updated);
        },
      },
      onClose: () => destroyModalInstance(instance),
    });

    createModalInstance(instance);
  }

  /**
   * Moves the caret to the structural node with the given uuid and scrolls it into view, so it's clear which node is
   * meant (e.g. which of several line breaks), then opens its annotation in the modal.
   *
   * @param {string} uuid - The node's `uuid` attribute.
   * @returns {void} This function does not return any value.
   */
  function revealStructuralAnnotation(uuid: string): void {
    editor.value?.commands.focusNode(uuid);
    openStructuralAnnotationEditor(uuid);
  }

  return { openStructuralAnnotationEditor, revealStructuralAnnotation };
}
